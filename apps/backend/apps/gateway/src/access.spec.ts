import { authorize, createRateLimiter, needsPublicTenant, User } from './access';

const tenant = { tenantId: 'tenant-1', tenantSlug: 'jacarau', tenantName: 'Jacaraú' };
const tecnico: User = { sub: '1', role: 'TECNICO', sectorId: null, name: 'T', ...tenant };
const responsavel: User = { sub: '2', role: 'RESPONSAVEL', sectorId: 's', name: 'R', ...tenant };
const platformAdmin: User = { sub: '3', role: 'PLATFORM_ADMIN', sectorId: null, tenantId: null, tenantSlug: null, tenantName: null, name: 'P' };

it('rotas públicas não pedem login', () => {
  expect(authorize('POST', '/api/tickets', null)).toBeNull();
  expect(authorize('GET', '/api/tickets/protocol/2026-0001', null)).toBeNull();
  expect(authorize('POST', '/api/auth/login', null)).toBeNull();
});

it('o resto exige token', () => {
  expect(authorize('GET', '/api/equipment', null)).toBe(401);
  expect(authorize('GET', '/api/tickets', null)).toBe(401);
});

it('responsável só lê inventário', () => {
  expect(authorize('GET', '/api/equipment', responsavel)).toBeNull();
  expect(authorize('GET', '/api/sectors/s/report.pdf', responsavel)).toBeNull(); // termo em PDF (escopo no asset-service)
  expect(authorize('POST', '/api/equipment', responsavel)).toBe(403);
  expect(authorize('GET', '/api/users', responsavel)).toBe(403);
  expect(authorize('GET', '/api/tickets', responsavel)).toBe(403);
});

it('técnico acessa tudo', () => {
  expect(authorize('DELETE', '/api/sectors/x', tecnico)).toBeNull();
  expect(authorize('POST', '/api/users', tecnico)).toBeNull();
  expect(authorize('POST', '/api/tenants', tecnico)).toBe(403);
});

it('administrador da plataforma só pode administrar prefeituras', () => {
  expect(authorize('GET', '/api/tenants', platformAdmin)).toBeNull();
  expect(authorize('POST', '/api/tenants', platformAdmin)).toBeNull();
  expect(authorize('GET', '/api/equipment', platformAdmin)).toBe(403);
  expect(authorize('GET', '/api/tickets', platformAdmin)).toBe(403);
  expect(authorize('GET', '/api/tenants/resolve/jacarau', platformAdmin)).toBe(403);
});

it('rotas públicas de inventário e chamados exigem contexto de prefeitura', () => {
  expect(needsPublicTenant('GET', '/api/sectors')).toBe(true);
  expect(needsPublicTenant('POST', '/api/tickets')).toBe(true);
  expect(needsPublicTenant('GET', '/api/tickets/protocol/JAC-ABCD-EFGH')).toBe(true);
  expect(needsPublicTenant('GET', '/api/tenants/public')).toBe(false);
});

it('compartilha o limite de login entre instâncias do gateway', async () => {
  const buckets = new Map<string, number>();
  const increment = jest.fn(async (key: string, windowMs: number) => {
    expect(windowMs).toBe(60_000);
    const count = (buckets.get(key) ?? 0) + 1;
    buckets.set(key, count);
    return count;
  });
  const gatewayA = createRateLimiter(increment);
  const gatewayB = createRateLimiter(increment);

  for (let i = 0; i < 3; i++) expect(await gatewayA('1.1.1.1', 'POST', '/api/auth/login')).toBe(false);
  expect(await gatewayB('1.1.1.1', 'POST', '/api/auth/login')).toBe(false);
  expect(await gatewayB('1.1.1.1', 'POST', '/api/auth/login')).toBe(false);
  expect(await gatewayA('1.1.1.1', 'POST', '/api/auth/login')).toBe(true);
  expect(await gatewayA('2.2.2.2', 'POST', '/api/auth/login')).toBe(false);
  expect(increment).toHaveBeenCalledWith('gestao-ti:rate-limit:1.1.1.1:0', 60_000);
});
