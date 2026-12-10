import { PrismaClient } from '.prisma/asset';
import { hashPassword } from './users';

export async function seed(db: PrismaClient) {
  const email = process.env.PLATFORM_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.PLATFORM_ADMIN_PASSWORD;
  if (!email || !password) throw new Error('Defina PLATFORM_ADMIN_EMAIL e PLATFORM_ADMIN_PASSWORD para configurar o administrador da plataforma.');

  const existing = await db.user.findUnique({ where: { email } });
  if (existing && existing.role !== 'PLATFORM_ADMIN')
    throw new Error('PLATFORM_ADMIN_EMAIL já pertence a um usuário municipal. Use um e-mail exclusivo para o administrador da plataforma.');
  if (!existing) {
    await db.user.create({
      data: { name: 'Administrador da plataforma', email, role: 'PLATFORM_ADMIN', tenantId: null, passwordHash: hashPassword(password) },
    });
  }
}
