// Apenas ambiente de testes: provisiona pela API pública da plataforma, sem alterar contas existentes.
const base = process.env.BASE_URL ?? 'http://localhost:8080/api';
const headers = { 'content-type': 'application/json', 'x-requested-with': 'gestao-ti' };
(async () => {
  const slug = process.env.TENANT_SLUG;
  if (!slug) throw new Error('Defina TENANT_SLUG para o ambiente de testes.');
  const login = await fetch(`${base}/auth/login`, { method: 'POST', headers, body: JSON.stringify({ email: process.env.PLATFORM_ADMIN_EMAIL, password: process.env.PLATFORM_ADMIN_PASSWORD }) });
  if (!login.ok) throw new Error(`Login da plataforma: HTTP ${login.status}`);
  headers.cookie = login.headers.get('set-cookie').split(';')[0];
  const existing = await fetch(`${base}/tenants`, { headers });
  if (!existing.ok) throw new Error(`Consulta de prefeituras: HTTP ${existing.status}`);
  if (!(await existing.json()).some((tenant) => tenant.slug === slug)) {
    const created = await fetch(`${base}/tenants`, { method: 'POST', headers, body: JSON.stringify({ slug, name: 'Prefeitura de Testes', adminName: 'Administrador', adminEmail: process.env.ADMIN_EMAIL, adminPassword: process.env.ADMIN_PASSWORD }) });
    if (!created.ok) throw new Error(`Preparação da prefeitura: HTTP ${created.status}`);
  }
  const municipal = await fetch(`${base}/auth/login`, { method: 'POST', headers, body: JSON.stringify({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }) });
  if (!municipal.ok) throw new Error(`O gestor de teste não autenticou: HTTP ${municipal.status}`);
  if ((await municipal.json()).user.tenantSlug !== slug) throw new Error('O gestor pertence a outra prefeitura; escolha credenciais exclusivas para o teste.');
  console.log('ok   prefeitura e gestor de testes preparados');
})().catch((error) => { console.error(error.message); process.exitCode = 1; });
