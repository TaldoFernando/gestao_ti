import { Body, Controller, Get, NotFoundException, Param, Post } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsEmail, IsNotEmpty, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { hashPassword } from './users';
import { db } from './db';

class CreateTenantDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString() @IsNotEmpty() @MaxLength(100) name: string;
  @IsString() @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, { message: 'Use um slug com letras minúsculas, números e hífens.' }) slug: string;
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString() @IsNotEmpty() @MaxLength(80) adminName: string;
  @IsEmail() adminEmail: string;
  @IsString() @MinLength(12) adminPassword: string;
}

@Controller('tenants')
export class TenantsController {
  @Get()
  list() {
    return db.tenant.findMany({
      orderBy: { name: 'asc' },
      include: { _count: { select: { users: true } } },
    });
  }

  @Get('public')
  listPublic() {
    return db.tenant.findMany({
      where: { active: true },
      select: { name: true, slug: true },
      orderBy: { name: 'asc' },
    });
  }

  @Get('public/:slug')
  async publicInfo(@Param('slug') slug: string) {
    const tenant = await db.tenant.findFirst({
      where: { slug, active: true },
      select: { name: true, slug: true },
    });
    if (!tenant) throw new NotFoundException('Prefeitura não encontrada ou inativa.');
    return tenant;
  }

  @Get('resolve/:slug')
  async resolve(@Param('slug') slug: string) {
    const tenant = await db.tenant.findFirst({
      where: { slug, active: true },
      select: { id: true, name: true, slug: true },
    });
    if (!tenant) throw new NotFoundException('Prefeitura não encontrada ou inativa.');
    return tenant;
  }

  @Post()
  async create(@Body() dto: CreateTenantDto) {
    return db.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({ data: { name: dto.name.trim(), slug: dto.slug } });
      const administrator = await tx.user.create({
        data: {
          tenantId: tenant.id,
          name: dto.adminName.trim(),
          email: dto.adminEmail.toLowerCase(),
          passwordHash: hashPassword(dto.adminPassword),
          role: 'TECNICO',
        },
        select: { id: true, name: true, email: true },
      });
      return { ...tenant, administrator };
    });
  }
}
