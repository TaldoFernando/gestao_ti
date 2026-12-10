import { BadRequestException, Body, Controller, Get, Headers, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, UnauthorizedException } from '@nestjs/common';
import { IsBoolean, IsEmail, IsEnum, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { db } from './db';

export function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}

export function checkPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(':');
  const candidate = scryptSync(password, salt, 64);
  return timingSafeEqual(candidate, Buffer.from(hash, 'hex'));
}

class LoginDto {
  @IsEmail() email: string;
  @IsString() @IsNotEmpty() password: string;
}

class CreateUserDto {
  @IsString() @IsNotEmpty() @MaxLength(80) name: string;
  @IsEmail() email: string;
  @IsString() @MinLength(8) password: string;
  @IsEnum(['TECNICO', 'RESPONSAVEL']) role: 'TECNICO' | 'RESPONSAVEL';
  @IsOptional() @IsUUID() sectorId?: string;
}

class UpdateProfileDto {
  @IsString() @IsNotEmpty() @MaxLength(80) name: string;
  @IsEmail() email: string;
  @IsString() @IsNotEmpty() currentPassword: string;
  @IsOptional() @IsString() @MinLength(8) password?: string;
}

class UpdateUserDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(80) name?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsEnum(['TECNICO', 'RESPONSAVEL']) role?: 'TECNICO' | 'RESPONSAVEL';
  @IsOptional() @IsUUID() sectorId?: string | null;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsString() @MinLength(8) password?: string;
}

const publicFields = { id: true, name: true, email: true, role: true, sectorId: true, active: true };

async function assertSectorInTenant(tenantId: string, sectorId?: string | null) {
  if (sectorId && !(await db.sector.findFirst({ where: { id: sectorId, tenantId }, select: { id: true } })))
    throw new BadRequestException('Setor não encontrado.');
}

// /auth/verify é interno: o gateway não expõe essa rota, só a chama no login.
@Controller()
export class UsersController {
  @Post('auth/verify') @HttpCode(200)
  async verify(@Body() dto: LoginDto) {
    const user = await db.user.findUnique({ where: { email: dto.email.toLowerCase() }, include: { tenant: true } });
    if (!user || !user.active || !checkPassword(dto.password, user.passwordHash)) throw new UnauthorizedException('E-mail ou senha inválidos.');
    if (user.role !== 'PLATFORM_ADMIN' && !user.tenant?.active) throw new UnauthorizedException('E-mail ou senha inválidos.');
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      sectorId: user.sectorId,
      tenantId: user.tenantId,
      tenantSlug: user.tenant?.slug ?? null,
      tenantName: user.tenant?.name ?? null,
    };
  }

  // Consultado pelo gateway em cada requisição para invalidar imediatamente a sessão de usuário desativado.
  @Get('auth/status/:id')
  async status(@Param('id', ParseUUIDPipe) id: string) {
    const user = await db.user.findUnique({ where: { id }, select: { active: true, tenantId: true, tenant: { select: { active: true } } } });
    if (!user) throw new NotFoundException('Usuário não encontrado.');
    return { active: user.active && (user.tenantId === null || user.tenant?.active === true), tenantId: user.tenantId };
  }

  @Get('users')
  list(@Headers('x-tenant-id') tenantId: string) {
    if (!tenantId) throw new UnauthorizedException('Prefeitura não identificada.');
    return db.user.findMany({ where: { tenantId }, select: publicFields, orderBy: { name: 'asc' } });
  }

  @Get('users/me')
  async profile(@Headers('x-user-id') userId: string, @Headers('x-tenant-id') tenantId: string) {
    if (!userId) throw new UnauthorizedException('FaÃ§a login para continuar.');
    if (!tenantId) throw new UnauthorizedException('Prefeitura não identificada.');
    const user = await db.user.findFirst({ where: { id: userId, tenantId }, select: publicFields });
    if (!user) throw new UnauthorizedException('UsuÃ¡rio nÃ£o encontrado.');
    return user;
  }

  @Patch('users/me')
  async updateProfile(@Headers('x-user-id') userId: string, @Headers('x-tenant-id') tenantId: string, @Body() dto: UpdateProfileDto) {
    if (!userId) throw new UnauthorizedException('FaÃ§a login para continuar.');
    if (!tenantId) throw new UnauthorizedException('Prefeitura não identificada.');
    const current = await db.user.findFirst({ where: { id: userId, tenantId } });
    if (!current || !checkPassword(dto.currentPassword, current.passwordHash))
      throw new UnauthorizedException('A senha atual estÃ¡ incorreta.');
    const data = {
      name: dto.name,
      email: dto.email.toLowerCase(),
      ...(dto.password ? { passwordHash: hashPassword(dto.password) } : {}),
    };
    return db.user.update({ where: { id: userId }, data, select: publicFields });
  }

  @Post('users')
  async create(@Body() { password, ...dto }: CreateUserDto, @Headers('x-tenant-id') tenantId: string) {
    if (!tenantId) throw new UnauthorizedException('Prefeitura não identificada.');
    await assertSectorInTenant(tenantId, dto.sectorId);
    return db.user.create({ data: { ...dto, tenantId, email: dto.email.toLowerCase(), passwordHash: hashPassword(password) }, select: publicFields });
  }

  @Patch('users/:id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateUserDto, @Headers('x-tenant-id') tenantId: string) {
    if (!tenantId) throw new UnauthorizedException('Prefeitura não identificada.');
    if (!(await db.user.findFirst({ where: { id, tenantId } }))) throw new NotFoundException('Usuário não encontrado.');
    await assertSectorInTenant(tenantId, dto.sectorId);
    const { password, ...fields } = dto;
    return db.user.update({
      where: { tenantId_id: { tenantId, id } },
      data: {
        ...fields,
        ...(fields.email ? { email: fields.email.toLowerCase() } : {}),
        ...(password ? { passwordHash: hashPassword(password) } : {}),
      },
      select: publicFields,
    });
  }
}
