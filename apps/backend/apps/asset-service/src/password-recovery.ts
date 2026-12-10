import { BadRequestException, Body, Controller, HttpCode, Logger, Post } from '@nestjs/common';
import { IsEmail, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createTransport } from 'nodemailer';
import type { PrismaClient } from '.prisma/asset';
import { db } from './db';
import { hashPassword } from './passwords';

export const RECOVERY_MESSAGE = 'Se o e-mail estiver cadastrado e ativo, você receberá um link para redefinir sua senha.';
const log = new Logger('PasswordRecovery');
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const eligible = (user: { active: boolean; tenantId: string | null; tenant: { active: boolean } | null }) => user.active && (!user.tenantId || user.tenant?.active === true);

function encryptionKey() {
  const secret = process.env.PASSWORD_RESET_SECRET || process.env.JWT_SECRET;
  if (!secret) throw new Error('Configure PASSWORD_RESET_SECRET ou JWT_SECRET.');
  return createHash('sha256').update(`password-recovery:v1:${secret}`).digest();
}
export function encryptToken(token: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const value = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), value].map((part) => part.toString('base64url')).join('.');
}
export function decryptToken(value: string) {
  const [iv, tag, content] = value.split('.').map((part) => Buffer.from(part, 'base64url'));
  const cipher = createDecipheriv('aes-256-gcm', encryptionKey(), iv);
  cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(content), cipher.final()]).toString('utf8');
}

export async function requestPasswordReset(client: PrismaClient, email: string) {
  const start = Date.now();
  const token = randomBytes(32).toString('hex');
  const encryptedToken = encryptToken(token);
  try {
    const user = await client.user.findUnique({ where: { email: email.trim().toLowerCase() }, include: { tenant: { select: { active: true } } } });
    if (user && eligible(user)) await client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${user.id} FOR UPDATE`;
      // Substitui links ainda não usados; avisos de trocas anteriores continuam na outbox.
      await tx.passwordReset.deleteMany({ where: { userId: user.id, usedAt: null } });
      await tx.passwordReset.create({ data: { userId: user.id, email: user.email, authVersion: user.authVersion, tokenHash: digest(token), encryptedToken, expiresAt: new Date(Date.now() + 30 * 60_000) } });
    });
  } finally {
    // Nenhum envio SMTP na requisição; mesma resposta e piso de duração em ambos os casos.
    await delay(Math.max(0, 250 - (Date.now() - start)));
  }
  return { message: RECOVERY_MESSAGE };
}

export async function resetPassword(client: PrismaClient, token: string, password: string) {
  const candidate = await client.passwordReset.findUnique({ where: { tokenHash: digest(token) }, select: { id: true, userId: true } });
  const invalid = () => new BadRequestException('Link inválido ou expirado. Solicite uma nova recuperação de senha.');
  if (!candidate) throw invalid();
  const passwordHash = hashPassword(password);
  await client.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${candidate.userId} FOR UPDATE`;
    const row = await tx.passwordReset.findUnique({ where: { id: candidate.id }, include: { user: { include: { tenant: { select: { active: true } } } } } });
    if (!row || row.usedAt || row.expiresAt <= new Date() || row.email !== row.user.email || row.authVersion !== row.user.authVersion || !eligible(row.user)) throw invalid();
    await tx.passwordReset.update({ where: { id: row.id }, data: { usedAt: new Date(), encryptedToken: null, attempts: 0, nextAttemptAt: new Date() } });
    await tx.user.update({ where: { id: row.userId }, data: { passwordHash, authVersion: { increment: 1 } } });
    await tx.passwordReset.deleteMany({ where: { userId: row.userId, id: { not: row.id }, usedAt: null } });
  });
  return { message: 'Senha redefinida. Entre com sua nova senha.' };
}

class ForgotPasswordDto {
  @IsEmail() @MaxLength(254) email: string;
}
class ResetPasswordDto {
  @IsString() @Matches(/^[a-f0-9]{64}$/) token: string;
  @IsString() @MinLength(8) @MaxLength(128) password: string;
}
@Controller('auth')
export class PasswordRecoveryController {
  @Post('forgot-password') @HttpCode(202)
  forgot(@Body() dto: ForgotPasswordDto) { return requestPasswordReset(db, dto.email); }

  @Post('reset-password') @HttpCode(200)
  reset(@Body() dto: ResetPasswordDto) { return resetPassword(db, dto.token, dto.password); }
}

// Outbox local de e-mail: durável, três tentativas e SKIP LOCKED para múltiplas réplicas.
// O link usa fragmento, que não é enviado ao servidor HTTP nem ao Referer.
export async function deliverPasswordMail(client: PrismaClient, send: (mail: { to: string; subject: string; text: string }) => Promise<unknown>) {
  return client.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "PasswordReset"
      WHERE "attempts" < 3 AND "nextAttemptAt" <= NOW()
      AND (("usedAt" IS NULL AND "sentAt" IS NULL AND "encryptedToken" IS NOT NULL AND "expiresAt" > NOW())
        OR ("usedAt" IS NOT NULL AND "noticeSentAt" IS NULL))
      ORDER BY "createdAt" FOR UPDATE SKIP LOCKED LIMIT 1`;
    if (!rows[0]) return false;
    const row = await tx.passwordReset.findUniqueOrThrow({ where: { id: rows[0].id }, include: { user: { include: { tenant: { select: { active: true } } } } } });
    try {
      if (!row.usedAt && (!eligible(row.user) || row.email !== row.user.email || row.authVersion !== row.user.authVersion)) {
        await tx.passwordReset.delete({ where: { id: row.id } });
        return true;
      }
      const base = new URL(process.env.PUBLIC_URL ?? 'http://localhost:8080');
      if (!['http:', 'https:'].includes(base.protocol) || (process.env.NODE_ENV === 'production' && process.env.COOKIE_SECURE !== 'false' && base.protocol !== 'https:')) throw new Error('PUBLIC_URL inválida para envio.');
      const link = new URL('/redefinir-senha', base);
      if (!row.usedAt) link.hash = `token=${decryptToken(row.encryptedToken!)}`;
      await send({ to: row.email, subject: row.usedAt ? 'Sua senha foi alterada' : 'Redefinir sua senha — TI Prefeitura', text: row.usedAt
        ? 'Sua senha foi alterada e as sessões anteriores foram encerradas. Se não foi você, solicite uma nova recuperação e avise o suporte da sua prefeitura.'
        : `Recebemos uma solicitação para redefinir sua senha. Acesse o link abaixo, válido por 30 minutos e de uso único:\n\n${link}\n\nSe você não solicitou a alteração, ignore este e-mail. Sua senha continua a mesma.` });
      await tx.passwordReset.update({ where: { id: row.id }, data: row.usedAt ? { noticeSentAt: new Date() } : { sentAt: new Date(), encryptedToken: null } });
    } catch {
      await tx.passwordReset.update({ where: { id: row.id }, data: { attempts: { increment: 1 }, nextAttemptAt: new Date(Date.now() + 10_000) } });
      log.warn('Envio de recuperação adiado; verifique a configuração SMTP.');
    }
    return true;
  }, { timeout: 15_000 });
}

export function startPasswordMailDelivery(client: PrismaClient) {
  const mailer = createTransport({ host: process.env.SMTP_HOST ?? 'localhost', port: Number(process.env.SMTP_PORT ?? 1025), secure: process.env.SMTP_SECURE === 'true', auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } : undefined, connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 5000 });
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  let ticks = 0;
  const tick = async () => {
    try {
      await deliverPasswordMail(client, (mail) => mailer.sendMail({ from: process.env.MAIL_FROM ?? 'TI Prefeitura <ti@prefeitura.example>', ...mail }));
      // Não manter tokens/payloads de recuperação indefinidamente no banco.
      if (++ticks % 300 === 0) await client.passwordReset.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 24 * 60 * 60_000) } } });
    } catch { log.warn('Outbox de recuperação temporariamente indisponível.'); }
    if (!stopped) { timer = setTimeout(tick, 2000); timer.unref(); }
  };
  void tick();
  return () => { stopped = true; clearTimeout(timer); mailer.close(); };
}
