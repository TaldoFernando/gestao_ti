import { expect, test } from '@playwright/test';
import { CSRF, TECNICO_STATE, unique } from './helpers';

test.use({ storageState: TECNICO_STATE });
test('usuário recupera a senha por e-mail sem intervenção do gestor', async ({ page, request }) => {
  const email = `recuperacao.${unique()}@example.com`;
  const password = 'SenhaInicial-2026!';
  const nextPassword = 'NovaSenhaRecuperada-2026!';
  const created = await request.post('/api/users', { headers: CSRF, data: { name: 'Recuperação E2E', email, password, role: 'RESPONSAVEL' } });
  expect(created.ok(), await created.text()).toBeTruthy();
  await page.goto('/login');
  await page.getByRole('link', { name: 'Esqueci minha senha' }).click();
  await expect(page.getByRole('heading', { name: 'Esqueci minha senha', exact: true })).toBeVisible();
  await page.getByLabel('E-mail').fill(email);
  await page.getByRole('button', { name: 'Enviar link de recuperação' }).click();
  await expect(page.getByRole('status')).toContainText('Se o e-mail estiver cadastrado');
  const mailpit = process.env.MAILPIT_URL ?? 'http://localhost:8025';
  let messageId = '';
  await expect.poll(async () => {
    const result = await request.get(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`);
    const body = await result.json(); messageId = body.messages?.find((m: { Subject: string }) => m.Subject.startsWith('Redefinir sua senha'))?.ID ?? '';
    return messageId;
  }, { timeout: 15_000 }).not.toBe('');
  const message = await (await request.get(`${mailpit}/api/v1/message/${messageId}`)).json();
  const link = String(message.Text).match(/https?:\/\/[^\s]+\/redefinir-senha#token=[a-f0-9]{64}/)?.[0];
  expect(link).toBeTruthy();
  const url = new URL(link!);
  await page.goto(url.pathname + url.hash);
  await expect(page).toHaveURL(/\/redefinir-senha$/);
  await page.getByLabel('Nova senha', { exact: true }).fill(nextPassword);
  await page.getByLabel('Confirme a nova senha').fill(nextPassword);
  await page.getByRole('button', { name: 'Salvar nova senha' }).click();
  await expect(page.getByRole('status')).toContainText('Senha redefinida');
  const token = new URLSearchParams(url.hash.slice(1)).get('token');
  const reused = await request.post('/api/auth/reset-password', { headers: CSRF, data: { token, password: 'OutraSenhaForte-2026!' } });
  expect(reused.status()).toBe(400);
  expect((await request.post('/api/auth/login', { headers: CSRF, data: { email, password } })).status()).toBe(401);
  expect((await request.post('/api/auth/login', { headers: CSRF, data: { email, password: nextPassword } })).status()).toBe(200);
});
