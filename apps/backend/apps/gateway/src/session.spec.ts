import request from 'supertest';
import type { INestApplication } from '@nestjs/common';

process.env.JWT_SECRET = 'test-secret-only';
process.env.PUBLIC_URL = 'http://localhost:8080';
process.env.RATE_LIMIT_OFF = '1';
const { createApp } = require('./main');
const user = {
  id: 'test-user', role: 'RESPONSAVEL', sectorId: null, name: 'Pessoa',
  tenantId: 'tenant-1', tenantSlug: 'jacarau', tenantName: 'Jacaraú',
};
let app: INestApplication;
const originalFetch = global.fetch;
beforeAll(async () => { app = await createApp(); await app.init(); });
afterAll(async () => { await app.close(); global.fetch = originalFetch; });
beforeEach(() => {
  global.fetch = jest.fn().mockImplementation(async (input: RequestInfo | URL) => ({
    ok: true,
    json: async () => String(input).includes('/api/auth/status/') ? { active: true, tenantId: user.tenantId } : user,
  } as Response));
});

it('login guarda JWT somente em cookie seguro e restaura sessão após recarregar', async () => {
  const res = await request(app.getHttpServer()).post('/api/auth/login').set('X-Requested-With', 'gestao-ti').send({ email: 'x@y.com', password: 'test' }).expect(200);
  expect(res.body.token).toBeUndefined();
  const cookie = res.headers['set-cookie'][0];
  expect(cookie).toContain('HttpOnly'); expect(cookie).toContain('Secure'); expect(cookie).toContain('SameSite=Strict');
  expect(cookie).toContain('Path=/api');
  const session = await request(app.getHttpServer()).get('/api/auth/session').set('Cookie', cookie.split(';')[0]).expect(200);
  expect(session.body.user.sub).toBe(user.id);
  await request(app.getHttpServer()).get('/api/notifications/dlq').set('Cookie', cookie.split(';')[0]).expect(403);
  const logout = await request(app.getHttpServer()).post('/api/auth/logout').set('X-Requested-With', 'gestao-ti').expect(204);
  expect(logout.headers['set-cookie'][0]).toContain('ti-session=;');
});
it('recusa CSRF em login, logout, multipart público e alterações autenticadas', async () => {
  for (const path of ['/api/auth/login', '/api/auth/logout', '/api/tickets', '/api/equipment']) {
    await request(app.getHttpServer()).post(path).expect(403);
    await request(app.getHttpServer()).post(path).set('X-Requested-With', 'gestao-ti').set('Origin', 'https://evil.example').expect(403);
  }
  expect(global.fetch).not.toHaveBeenCalled();
});
it('aceita a origem configurada e rejeita cookies inválidos e Bearer legado', async () => {
  await request(app.getHttpServer()).post('/api/auth/login').set('X-Requested-With', 'gestao-ti').set('Origin', 'http://localhost:8080').send({}).expect(200);
  await request(app.getHttpServer()).get('/api/equipment').set('Cookie', 'ti-session=invalid').expect(401);
  await request(app.getHttpServer()).get('/api/equipment').set('Authorization', 'Bearer invalid').expect(401);
});

it('resolve a prefeitura pública no gateway e não confia em x-tenant-id enviado pelo cliente', async () => {
  const calls: { input: RequestInfo | URL; init?: RequestInit }[] = [];
  global.fetch = jest.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ input, init });
    if (String(input).endsWith('/api/tenants/resolve/jacarau'))
      return new Response(JSON.stringify({ id: 'tenant-real', slug: 'jacarau', name: 'Jacaraú' }), { status: 200 });
    return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;

  await request(app.getHttpServer())
    .get('/api/sectors')
    .set('x-tenant-slug', 'jacarau')
    .set('x-tenant-id', 'tenant-spoofed')
    .expect(200);

  const proxied = calls.find(({ input }) => String(input).endsWith('/api/sectors'));
  expect(new Headers(proxied?.init?.headers).get('x-tenant-id')).toBe('tenant-real');
  expect(new Headers(proxied?.init?.headers).get('x-tenant-slug')).toBe('jacarau');
});

it('recusa operações públicas de prefeitura sem slug', async () => {
  await request(app.getHttpServer()).get('/api/sectors').expect(400);
});

it('usa o tenant do JWT e descarta x-tenant-id falsificado em rotas autenticadas', async () => {
  const login = await request(app.getHttpServer())
    .post('/api/auth/login')
    .set('X-Requested-With', 'gestao-ti')
    .send({ email: 'x@y.com', password: 'test' })
    .expect(200);
  const cookie = login.headers['set-cookie'][0].split(';')[0];
  const calls: { input: RequestInfo | URL; init?: RequestInit }[] = [];
  global.fetch = jest.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ input, init });
    if (String(input).includes('/api/auth/status/'))
      return new Response(JSON.stringify({ active: true, tenantId: user.tenantId }), { status: 200 });
    return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;

  await request(app.getHttpServer())
    .get('/api/equipment')
    .set('Cookie', cookie)
    .set('x-tenant-id', 'tenant-spoofed')
    .expect(200);
  const proxied = calls.find(({ input }) => String(input).endsWith('/api/equipment'));
  expect(new Headers(proxied?.init?.headers).get('x-tenant-id')).toBe(user.tenantId);
});

it('usa o slug do portal público mesmo quando há sessão de outra prefeitura', async () => {
  const login = await request(app.getHttpServer())
    .post('/api/auth/login')
    .set('X-Requested-With', 'gestao-ti')
    .send({ email: 'x@y.com', password: 'test' })
    .expect(200);
  const cookie = login.headers['set-cookie'][0].split(';')[0];
  const calls: { input: RequestInfo | URL; init?: RequestInit }[] = [];
  global.fetch = jest.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ input, init });
    if (String(input).includes('/api/auth/status/'))
      return new Response(JSON.stringify({ active: true, tenantId: user.tenantId }), { status: 200 });
    if (String(input).endsWith('/api/tenants/resolve/public-outra'))
      return new Response(JSON.stringify({ id: 'public-tenant', slug: 'public-outra', name: 'Outra prefeitura' }), { status: 200 });
    return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;

  await request(app.getHttpServer())
    .get('/api/sectors')
    .set('Cookie', cookie)
    .set('x-tenant-slug', 'public-outra')
    .expect(200);
  const proxied = calls.find(({ input }) => String(input).endsWith('/api/sectors'));
  const headers = new Headers(proxied?.init?.headers);
  expect(headers.get('x-tenant-id')).toBe('public-tenant');
  expect(headers.get('x-user-role')).toBeNull();
});

it('encaminha recuperação sem login, mas exige CSRF e não aceita origem externa', async () => {
  for (const route of ['forgot-password', 'reset-password']) {
    await request(app.getHttpServer()).post(`/api/auth/${route}`).send({}).expect(403);
    await request(app.getHttpServer()).post(`/api/auth/${route}`).set('X-Requested-With', 'gestao-ti').set('Origin', 'https://externo.example').send({}).expect(403);
  }
  global.fetch = jest.fn().mockResolvedValue(new Response(JSON.stringify({ message: 'Solicitação recebida.' }), { status: 202 }));
  await request(app.getHttpServer()).post('/api/auth/forgot-password').set('X-Requested-With', 'gestao-ti').send({ email: 'user@example.com' }).expect(202);
  expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining('/api/auth/forgot-password'), expect.objectContaining({ method: 'POST' }));
});

it('recusa a sessão antiga quando a versão de credenciais muda', async () => {
  const login = await request(app.getHttpServer()).post('/api/auth/login').set('X-Requested-With', 'gestao-ti').send({ email: 'x@y.com', password: 'test' }).expect(200);
  global.fetch = jest.fn().mockResolvedValue(new Response(JSON.stringify({ active: true, tenantId: user.tenantId, authVersion: 1 }), { status: 200 }));
  await request(app.getHttpServer()).get('/api/auth/session').set('Cookie', login.headers['set-cookie'][0].split(';')[0]).expect(401);
});
