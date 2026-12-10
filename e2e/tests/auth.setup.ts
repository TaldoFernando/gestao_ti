import { expect, test as setup } from '@playwright/test';
import { ADMIN, CSRF, PLATFORM_ADMIN, TECNICO_STATE, TENANT_SLUG } from './helpers';

// Provisiona uma prefeitura de teste e autentica seu gestor para os testes da área logada.
setup('login do técnico', async ({ request }) => {
  const platformLogin = await request.post('/api/auth/login', { headers: CSRF, data: PLATFORM_ADMIN });
  expect(platformLogin.ok(), await platformLogin.text()).toBeTruthy();

  const tenantsResponse = await request.get('/api/tenants', { headers: CSRF });
  expect(tenantsResponse.ok(), await tenantsResponse.text()).toBeTruthy();
  const tenants = await tenantsResponse.json() as { slug: string }[];
  if (!tenants.some((tenant) => tenant.slug === TENANT_SLUG)) {
    const create = await request.post('/api/tenants', {
      headers: CSRF,
      data: {
        name: 'Prefeitura de Testes',
        slug: TENANT_SLUG,
        adminName: 'Administrador E2E',
        adminEmail: ADMIN.email,
        adminPassword: ADMIN.password,
      },
    });
    expect(create.ok(), await create.text()).toBeTruthy();
  }

  const res = await request.post('/api/auth/login', { headers: CSRF, data: ADMIN });
  expect(res.ok(), await res.text()).toBeTruthy();
  await request.storageState({ path: TECNICO_STATE });
});
