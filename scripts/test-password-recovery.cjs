// Executar no asset-service do Compose de testes. Não envia e-mail para destinatário real.
const assert = require('node:assert/strict');
const { randomBytes, randomUUID, createHash } = require('node:crypto');
const { PrismaClient } = require('.prisma/asset');
const { hashPassword, checkPassword } = require('/app/dist/apps/asset-service/src/passwords.js');
const { resetPassword } = require('/app/dist/apps/asset-service/src/password-recovery.js');
const db = new PrismaClient();
const base = 'http://gateway:3000/api';
let counter = 1;
async function call(path, data, cookie) {
  return fetch(base + path, { method: data ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-requested-with': 'gestao-ti', 'x-forwarded-for': `198.18.0.${counter++}`, ...(cookie ? { cookie } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) });
}
(async () => {
  const run = randomUUID();
  const tenants = [];
  const users = [];
  const initial = 'SenhaInicialTeste-2026!';
  const password = 'SenhaRecuperadaTeste-2026!';
  try {
    for (let i = 0; i < 2; i++) {
      const tenant = await db.tenant.create({ data: { slug: `recovery-${run}-${i}`, name: `Recuperação teste ${i}` } }); tenants.push(tenant);
      users.push(await db.user.create({ data: { tenantId: tenant.id, name: 'Teste recuperação', email: `reset-${run}-${i}@example.com`, role: 'TECNICO', passwordHash: hashPassword(initial) } }));
    }
    const before = await call('/auth/login', { email: users[0].email, password: initial }); assert.equal(before.status, 200);
    const cookie = before.headers.get('set-cookie').split(';')[0];
    const known = await call('/auth/forgot-password', { email: users[0].email });
    const unknown = await call('/auth/forgot-password', { email: `missing-${run}@example.com` });
    assert.equal(known.status, 202); assert.equal(unknown.status, 202); assert.deepEqual(await known.json(), await unknown.json());
    let token;
    for (let i = 0; i < 30; i++) {
      const search = await (await fetch(`http://mailpit:8025/api/v1/search?query=${encodeURIComponent(`to:${users[0].email}`)}`)).json();
      const mail = search.messages?.find((m) => m.Subject.startsWith('Redefinir sua senha'));
      if (mail) { const message = await (await fetch(`http://mailpit:8025/api/v1/message/${mail.ID}`)).json(); token = message.Text.match(/#token=([a-f0-9]{64})/)?.[1]; }
      if (token) break;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    assert.ok(token, 'e-mail de recuperação chegou ao Mailpit');
    const outcomes = await Promise.all([call('/auth/reset-password', { token, password }), call('/auth/reset-password', { token, password })]);
    assert.deepEqual(outcomes.map((r) => r.status).sort(), [200, 400]);
    assert.equal((await call('/auth/session', undefined, cookie)).status, 401);
    assert.equal((await call('/auth/login', { email: users[0].email, password: initial })).status, 401);
    assert.equal((await call('/auth/login', { email: users[0].email, password })).status, 200);
    const untouched = await db.user.findUnique({ where: { id: users[1].id } });
    assert.ok(checkPassword(initial, untouched.passwordHash), 'conta da outra prefeitura não foi alterada');
    const rawToken = randomBytes(32).toString('hex');
    const row = await db.passwordReset.create({ data: { userId: users[1].id, email: users[1].email, tokenHash: createHash('sha256').update(rawToken).digest('hex'), authVersion: 0, expiresAt: new Date(0), sentAt: new Date() } });
    await assert.rejects(resetPassword(db, rawToken, password), /Link inválido/);
    await db.passwordReset.update({ where: { id: row.id }, data: { expiresAt: new Date(Date.now() + 60_000) } });
    await db.tenant.update({ where: { id: tenants[1].id }, data: { active: false } });
    await assert.rejects(resetPassword(db, rawToken, password), /Link inválido/);
    console.log('ok   recuperação: e-mail real no Mailpit, resposta genérica, uso único concorrente, expiração, isolamento e revogação de sessões');
  } finally {
    await db.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await db.tenant.deleteMany({ where: { id: { in: tenants.map((t) => t.id) } } });
    await db.$disconnect();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
