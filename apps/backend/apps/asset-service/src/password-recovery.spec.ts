import { decryptToken, deliverPasswordMail, encryptToken, RECOVERY_MESSAGE, requestPasswordReset, resetPassword } from './password-recovery';
import { checkPassword } from './passwords';
import type { PrismaClient } from '.prisma/asset';
process.env.JWT_SECRET = 'test-password-recovery-only';
const user = { id: 'user-1', email: 'user@example.com', active: true, tenantId: 'tenant-1', tenant: { active: true }, authVersion: 0 };
function database(account: unknown = user) {
  const tx = { $queryRaw: jest.fn().mockResolvedValue([]), passwordReset: { create: jest.fn(), deleteMany: jest.fn(), findUnique: jest.fn(), findUniqueOrThrow: jest.fn(), update: jest.fn() }, user: { update: jest.fn() } };
  const client = { user: { findUnique: jest.fn().mockResolvedValue(account) }, passwordReset: { findUnique: jest.fn().mockResolvedValue({ id: 'reset-1', userId: user.id }) }, $transaction: jest.fn(async (fn) => fn(tx)) };
  return { tx, client, db: client as unknown as PrismaClient };
}
it('cifra o token da outbox com autenticação e não aceita conteúdo adulterado', () => {
  const value = encryptToken('token-secreto');
  expect(value).not.toContain('token-secreto');
  expect(decryptToken(value)).toBe('token-secreto');
  const parts = value.split('.'); parts[1] = Buffer.alloc(16).toString('base64url');
  expect(() => decryptToken(parts.join('.'))).toThrow();
});
it('solicitação guarda hash e token cifrado sem alterar a senha', async () => {
  const { db, tx } = database();
  expect(await requestPasswordReset(db, 'USER@example.com')).toEqual({ message: RECOVERY_MESSAGE });
  const record = tx.passwordReset.create.mock.calls[0][0].data;
  expect(record.tokenHash).toMatch(/^[a-f0-9]{64}$/);
  expect(decryptToken(record.encryptedToken)).toMatch(/^[a-f0-9]{64}$/);
  expect(record.expiresAt.getTime() - Date.now()).toBeGreaterThan(29 * 60_000);
  expect(tx.user.update).not.toHaveBeenCalled();
});
it.each([null, { ...user, active: false }, { ...user, tenant: { active: false } }])('não revela conta ausente/inativa nem emite link', async (account) => {
  const { db, tx } = database(account);
  expect(await requestPasswordReset(db, 'user@example.com')).toEqual({ message: RECOVERY_MESSAGE });
  expect(tx.passwordReset.create).not.toHaveBeenCalled();
});
it.each([
  { expiresAt: new Date(0) }, { usedAt: new Date() }, { email: 'outro@example.com' }, { authVersion: 2 }, { user: { ...user, active: false } },
])('rejeita token expirado, usado, e-mail alterado, versão antiga ou conta inativa', async (overrides) => {
  const { db, tx } = database();
  tx.passwordReset.findUnique.mockResolvedValue({ id: 'reset-1', userId: user.id, email: user.email, expiresAt: new Date(Date.now() + 60_000), usedAt: null, authVersion: 0, user, ...overrides });
  await expect(resetPassword(db, 'a'.repeat(64), 'NovaSenhaForte-2026')).rejects.toThrow('Link inválido');
  expect(tx.user.update).not.toHaveBeenCalled();
});
it('consome token e incrementa a versão para invalidar sessões anteriores', async () => {
  const { db, tx } = database();
  tx.passwordReset.findUnique.mockResolvedValue({ id: 'reset-1', userId: user.id, email: user.email, expiresAt: new Date(Date.now() + 60_000), usedAt: null, authVersion: 0, user });
  await resetPassword(db, 'a'.repeat(64), 'NovaSenhaForte-2026');
  const data = tx.user.update.mock.calls[0][0].data;
  expect(data.authVersion).toEqual({ increment: 1 });
  expect(checkPassword('NovaSenhaForte-2026', data.passwordHash)).toBe(true);
  expect(tx.passwordReset.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ encryptedToken: null, usedAt: expect.any(Date) }) }));
});

it('falha SMTP preserva a outbox e agenda retry sem mudar a senha', async () => {
  const { db, tx } = database();
  tx.$queryRaw.mockResolvedValue([{ id: 'reset-1' }]);
  tx.passwordReset.findUniqueOrThrow.mockResolvedValue({ id: 'reset-1', userId: user.id, email: user.email, authVersion: 0, usedAt: null, encryptedToken: encryptToken('a'.repeat(64)), user });
  const send = jest.fn().mockRejectedValue(new Error('SMTP indisponível'));
  await deliverPasswordMail(db, send);
  expect(tx.passwordReset.update).toHaveBeenCalledWith({ where: { id: 'reset-1' }, data: { attempts: { increment: 1 }, nextAttemptAt: expect.any(Date) } });
  expect(tx.user.update).not.toHaveBeenCalled();
});
