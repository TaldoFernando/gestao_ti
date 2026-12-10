import { createHash } from 'node:crypto';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import express, { type NextFunction, type Request, type Response } from 'express';
import { Readable } from 'node:stream';
import { HealthController, httpMetrics, startMetricsServer } from '@app/common';
import { deadLetters } from './dlq';
import { COOKIE, cookieOptions, sessionToken, csrfAllowed, clearSession } from './session';
import { authorize, needsPublicTenant, type User } from './access';
import { closeRateLimiter, connectRateLimiter, rateLimited } from './rate-limit';

const ASSET = process.env.ASSET_SERVICE_URL ?? 'http://localhost:3002';
const TICKET = process.env.TICKET_SERVICE_URL ?? 'http://localhost:3001';
const tenantCache = new Map<string, { tenant: { id: string; slug: string; name: string }; expiresAt: number }>();
const TENANT_CACHE_TTL_MS = 30_000;
const secret = process.env.JWT_SECRET;
if (!secret) throw new Error('JWT_SECRET não definido.');
const jwt = new JwtService({ secret, signOptions: { expiresIn: '8h' } });

// Prefixo da rota → serviço. O gateway não lê o corpo; repassa o stream (serve para multipart depois).
const routes: [RegExp, string][] = [
  [/^\/api\/(sectors|equipment|users|tenants)(\/|$)/, ASSET],
  [/^\/api\/tickets(\/|$)/, TICKET],
];

function currentUser(req: Request): User | null {
  const token = sessionToken(req);
  if (!token) return null;
  try {
    return jwt.verify<User>(token);
  } catch {
    return null;
  }
}

async function guard(req: Request, res: Response, next: NextFunction) {
  let limited: boolean;
  try {
    limited = await rateLimited(req.ip ?? '', req.method, req.path);
  } catch {
    res.status(503).json({ message: 'Proteção contra excesso de requisições temporariamente indisponível.' });
    return;
  }
  if (limited) {
    res.status(429).json({ message: 'Muitas requisições. Tente de novo em um minuto.' });
    return;
  }
  if (!csrfAllowed(req)) return void res.status(403).json({ message: 'Origem ou cabeçalho de proteção CSRF inválido.' });
  const user = currentUser(req);
  // Uma sessão antiga desativada não pode impedir o login de outra conta nem o logout.
  if (user && !['/api/auth/login', '/api/auth/logout', '/api/auth/forgot-password', '/api/auth/reset-password'].includes(req.path)) {
    const status = await fetch(`${ASSET}/api/auth/status/${encodeURIComponent(user.sub)}`).catch(() => null);
    if (!status) return void res.status(503).json({ message: 'Serviço de autenticação temporariamente indisponível.' });
    const state = status.ok ? await status.json().catch(() => ({ active: false, tenantId: null })) : null;
    if (!state?.active || state.tenantId !== user.tenantId || (state.authVersion ?? 0) !== (user.authVersion ?? 0)) {
      clearSession(res);
      return void res.status(401).json({ message: 'Sua sessão não é mais válida. Entre novamente.' });
    }
  }
  const denied = authorize(req.method, req.path, user);
  if (denied) {
    res.status(denied).json({ message: denied === 401 ? 'Faça login para continuar.' : 'Acesso não permitido para o seu perfil.' });
    return;
  }
  // Os serviços confiam nestes cabeçalhos; nunca aceitar os que vêm do cliente.
  const tenantSlug = req.headers['x-tenant-slug'];
  const publicTenantRoute = needsPublicTenant(req.method, req.path);
  const usePublicTenant = publicTenantRoute && (tenantSlug !== undefined || !user?.tenantId);
  for (const h of ['x-user-id', 'x-user-role', 'x-user-sector', 'x-user-name', 'x-tenant-id', 'x-tenant-slug', 'x-tenant-name']) delete req.headers[h];
  if (user && !usePublicTenant) Object.assign(req.headers, { 'x-user-id': user.sub, 'x-user-role': user.role, 'x-user-sector': user.sectorId ?? '', 'x-user-name': encodeURIComponent(user.name) });

  if (user?.tenantId && !usePublicTenant) {
    Object.assign(req.headers, {
      'x-tenant-id': user.tenantId,
      'x-tenant-slug': user.tenantSlug ?? '',
      'x-tenant-name': encodeURIComponent(user.tenantName ?? ''),
    });
  } else if (usePublicTenant) {
    if (typeof tenantSlug !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(tenantSlug))
      return void res.status(400).json({ message: 'Informe a prefeitura para continuar.' });
    const cached = tenantCache.get(tenantSlug);
    let tenant = cached && cached.expiresAt > Date.now() ? cached.tenant : undefined;
    if (!tenant) {
      const lookup = await fetch(`${ASSET}/api/tenants/resolve/${encodeURIComponent(tenantSlug)}`).catch(() => null);
      if (!lookup) return void res.status(503).json({ message: 'Serviço de prefeituras temporariamente indisponível.' });
      if (lookup.status === 404) return void res.status(404).json({ message: 'Prefeitura não encontrada ou inativa.' });
      if (!lookup.ok) return void res.status(503).json({ message: 'Não foi possível identificar a prefeitura.' });
      tenant = await lookup.json() as { id: string; slug: string; name: string };
      tenantCache.set(tenantSlug, { tenant, expiresAt: Date.now() + TENANT_CACHE_TTL_MS });
    }
    Object.assign(req.headers, {
      'x-tenant-id': tenant.id,
      'x-tenant-slug': tenant.slug,
      'x-tenant-name': encodeURIComponent(tenant.name),
    });
  }
  next();
}

async function login(req: Request, res: Response) {
  const upstream = await fetch(`${ASSET}/api/auth/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(req.body ?? {}),
  }).catch(() => null);
  if (!upstream) return res.status(503).json({ message: 'Serviço temporariamente indisponível.' });
  const body = await upstream.json();
  if (!upstream.ok) return res.status(upstream.status).json(body);
  const user: User = {
    sub: body.id,
    authVersion: body.authVersion ?? 0,
    role: body.role,
    sectorId: body.sectorId,
    tenantId: body.tenantId,
    tenantSlug: body.tenantSlug,
    tenantName: body.tenantName,
    name: body.name,
  };
  res.cookie(COOKIE, jwt.sign(user), cookieOptions());
  res.setHeader('Cache-Control', 'no-store');
  res.json({ user });
}

async function passwordRecovery(req: Request, res: Response) {
  if (req.path.endsWith('forgot-password') && typeof req.body?.email === 'string') {
    const key = createHash('sha256').update(req.body.email.trim().toLowerCase()).digest('hex');
    try {
      if (await rateLimited(`recovery-account:${key}`, 'POST', '/api/auth/forgot-password'))
        return res.status(202).json({ message: 'Se o e-mail estiver cadastrado e ativo, você receberá um link para redefinir sua senha.' });
    } catch { return res.status(503).json({ message: 'Serviço temporariamente indisponível.' }); }
  }
  try {
    const upstream = await fetch(`${ASSET}${req.path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(req.body ?? {}), signal: AbortSignal.timeout(10_000) });
    res.setHeader('Cache-Control', 'no-store');
    return res.status(upstream.status).json(await upstream.json());
  } catch { return res.status(503).json({ message: 'Serviço temporariamente indisponível.' }); }
}

async function proxy(req: Request, res: Response, next: NextFunction) {
  const target = routes.find(([re]) => re.test(req.path))?.[1];
  if (!target) return next();
  try {
    const hasBody = !['GET', 'HEAD'].includes(req.method);
    const upstream = await fetch(target + req.originalUrl, {
      method: req.method,
      headers: { ...Object.fromEntries(Object.entries(req.headers).filter(([key]) => !['cookie', 'authorization'].includes(key))) as Record<string, string>, host: new URL(target).host },
      body: hasBody ? (Readable.toWeb(req) as ReadableStream) : undefined,
      duplex: 'half',
    } as RequestInit);
    res.status(upstream.status);
    upstream.headers.forEach((value, key) => {
      if (!['content-encoding', 'content-length', 'transfer-encoding', 'connection'].includes(key)) res.setHeader(key, value);
    });
    res.send(Buffer.from(await upstream.arrayBuffer()));
  } catch {
    // Serviço fora do ar não derruba o gateway (isolamento de falhas, ADR 01).
    res.status(503).json({ message: 'Serviço temporariamente indisponível.' });
  }
}

@Module({ controllers: [HealthController] })
export class AppModule {}

export async function createApp() {
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  // IP real vem do nginx. Atrás de mais um proxy (borda do blue-green, ADR 0008) são 2 saltos.
  app.getHttpAdapter().getInstance().set('trust proxy', Number(process.env.TRUST_PROXY_HOPS ?? 1));
  app.use(httpMetrics);
  app.use(guard);
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'POST' || !/^\/api\/auth\/(forgot-password|reset-password)$/.test(req.path)) return next();
    return express.json({ limit: '8kb' })(req, res, () => passwordRecovery(req, res));
  });
  app.use('/api/auth/login', express.json(), (req: Request, res: Response, next: NextFunction) =>
    req.method === 'POST' ? login(req, res) : next());
  app.use('/api/auth/session', (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET') return next();
    res.setHeader('Cache-Control', 'no-store');
    const user = currentUser(req);
    return user ? res.json({ user }) : res.status(401).json({ message: 'Sessão expirada.' });
  });
  app.use('/api/auth/logout', (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'POST') return next();
    clearSession(res);
    res.status(204).end();
  });
  app.use((req: Request, res: Response, next: NextFunction) => /^\/api\/notifications\/dlq(?:\/[a-f0-9]+)?$/.test(req.path) ? deadLetters(req, res) : next());
  app.use(proxy);
  app.setGlobalPrefix('api');
  return app;
}
if (require.main === module) {
  startMetricsServer();
  connectRateLimiter().then(async () => {
    const app = await createApp();
    app.enableShutdownHooks();
    process.once('SIGTERM', () => void closeRateLimiter());
    process.once('SIGINT', () => void closeRateLimiter());
    await app.listen(process.env.PORT ?? 3000);
  }).catch((error) => {
    console.error(`Falha ao iniciar o rate limit distribuído: ${error.message}`);
    process.exit(1);
  });
}
