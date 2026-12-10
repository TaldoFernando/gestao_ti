import {
  ArgumentsHost, BadRequestException, Body, Catch, ConflictException, Controller, Delete, ExceptionFilter,
  Get, Headers, HttpCode, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, StreamableFile, ValidationPipe,
  UnauthorizedException,
} from '@nestjs/common';
import { BaseExceptionFilter, NestFactory } from '@nestjs/core';
import { HealthController, httpMetrics, startMetricsServer } from '@app/common';
import { Prisma } from '.prisma/asset';
import { db } from './db';
import { PasswordRecoveryController, startPasswordMailDelivery } from './password-recovery';
import { UsersController } from './users';
import { CreateEquipmentDto, CreateSectorDto, UpdateEquipmentDto, UpdateSectorDto } from './dto';
import { seed } from './seed';
import { buildReportPdf, reportNumber, slug } from './report';
import { TenantsController } from './tenants';

// Converte erros de constraint do Postgres em respostas HTTP; a regra de negócio vive no schema.
@Catch(Prisma.PrismaClientKnownRequestError)
class PrismaErrorFilter extends BaseExceptionFilter implements ExceptionFilter {
  catch(e: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost) {
    const map: Record<string, Error> = {
      P2002: new ConflictException('Registro duplicado (slug, patrimônio ou e-mail já cadastrado).'),
      P2003: new ConflictException('Remova ou transfira os locais vinculados antes de excluir este setor.'),
      P2025: new NotFoundException('Registro não encontrado.'),
    };
    super.catch(map[e.code] ?? e, host);
  }
}

type Hdrs = Record<string, string | undefined>;
const tenantOf = (h: Hdrs) => {
  const tenantId = h['x-tenant-id'];
  if (!tenantId) throw new UnauthorizedException('Prefeitura não identificada.');
  return tenantId;
};

@Controller('sectors')
class SectorsController {
  @Get()
  async list(@Headers() h: Hdrs) {
    const tenantId = tenantOf(h);
    const ids = await scope(h);
    return db.sector.findMany({
      where: { tenantId, ...(ids ? { id: { in: ids } } : {}) },
      orderBy: { name: 'asc' },
      include: { _count: { select: { equipment: true } } },
    });
  }

  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) id: string, @Headers() h: Hdrs) {
    const tenantId = tenantOf(h);
    const ids = await scope(h);
    if (ids && !ids.includes(id)) notFound();
    return (await db.sector.findFirst({ where: { id, tenantId }, include: { children: true } })) ?? notFound();
  }

  /**
   * Termo de responsabilidade do setor em PDF (issue #20): equipamentos do setor e dos locais vinculados,
   * com nº, data de emissão e assinaturas. Responsável só gera o do próprio setor (ou de um local dele).
   */
  @Get(':id/report.pdf')
  async report(@Param('id', ParseUUIDPipe) id: string, @Headers() h: Hdrs) {
    const tenantId = tenantOf(h);
    const ids = await scope(h);
    if (ids && !ids.includes(id)) notFound();
    const sector = (await db.sector.findFirst({ where: { id, tenantId }, include: { parent: true, children: true } })) ?? notFound();
    const names = new Map([[sector.id, sector.name], ...sector.children.map((c) => [c.id, c.name] as [string, string])]);
    const equipment = await db.equipment.findMany({ where: { tenantId, sectorId: { in: [...names.keys()] } } });
    // Mesma ordem da tela: por local, depois por nome.
    const items = equipment
      .map((e) => ({ ...e, local: names.get(e.sectorId ?? '') ?? '' }))
      .sort((a, b) => (a.sectorId === b.sectorId ? 0 : a.sectorId === sector.id ? -1 : b.sectorId === sector.id ? 1 : a.local.localeCompare(b.local, 'pt-BR')) || a.name.localeCompare(b.name, 'pt-BR'));
    const issuedAt = new Date();
    const pdf = await buildReportPdf({ sectorName: sector.name, parentName: sector.parent?.name ?? null, items, issuedAt, number: reportNumber(sector.id, issuedAt) });
    return new StreamableFile(pdf, { type: 'application/pdf', disposition: `inline; filename="termo-${slug(sector.name)}.pdf"`, length: pdf.length });
  }

  @Post()
  async create(@Body() dto: CreateSectorDto, @Headers() h: Hdrs) {
    const tenantId = tenantOf(h);
    await assertParentIsRoot(dto.parentId, tenantId);
    return db.sector.create({ data: { ...dto, tenantId } });
  }

  @Patch(':id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateSectorDto, @Headers() h: Hdrs) {
    const tenantId = tenantOf(h);
    if (!(await db.sector.findFirst({ where: { id, tenantId } }))) notFound();
    if (dto.parentId === id) throw new BadRequestException('Um setor não pode ser vinculado a ele mesmo.');
    await assertParentIsRoot(dto.parentId, tenantId);
    if (dto.parentId && (await db.sector.count({ where: { tenantId, parentId: id } })))
      throw new BadRequestException('Um setor principal com locais vinculados não pode virar local de outro.');
    return db.sector.update({ where: { tenantId_id: { tenantId, id } }, data: dto });
  }

  @Delete(':id') @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string, @Headers() h: Hdrs) {
    const tenantId = tenantOf(h);
    await db.$transaction(async (tx) => {
      if (!(await tx.sector.findFirst({ where: { id, tenantId } }))) notFound();
      if (await tx.sector.count({ where: { tenantId, parentId: id } }))
        throw new ConflictException('Remova ou transfira os locais vinculados antes de excluir este setor.');
      await tx.equipment.updateMany({ where: { tenantId, sectorId: id }, data: { sectorId: null } });
      await tx.user.updateMany({ where: { tenantId, sectorId: id }, data: { sectorId: null } });
      await tx.sector.delete({ where: { tenantId_id: { tenantId, id } } });
    });
  }
}

const byName = (h: Hdrs) => decodeURIComponent(h['x-user-name'] ?? 'Sistema');

/**
 * Setores que o usuário pode ver. null = todos (técnico).
 * Responsável vê o próprio setor e, se for principal, os locais vinculados. Sem setor, não vê nada.
 */
async function scope(h: Hdrs): Promise<string[] | null> {
  const tenantId = tenantOf(h);
  if (h['x-user-role'] !== 'RESPONSAVEL') return null;
  const own = h['x-user-sector'];
  if (!own) return [];
  const children = await db.sector.findMany({ where: { tenantId, parentId: own }, select: { id: true } });
  return [own, ...children.map((c) => c.id)];
}

async function assertVisible(h: Hdrs, equipmentId: string) {
  const tenantId = tenantOf(h);
  const ids = await scope(h);
  const e = await db.equipment.findFirst({ where: { id: equipmentId, tenantId } });
  if (!e || (ids && !ids.includes(e.sectorId ?? ''))) notFound();
  return e;
}

const sectorLabel = async (id: string | null | undefined, tenantId: string) => {
  if (!id) return null;
  const s = await db.sector.findFirst({ where: { id, tenantId }, include: { parent: true } });
  return s ? (s.parent ? `${s.parent.name} › ${s.name}` : s.name) : null;
};

@Controller('equipment')
class EquipmentController {
  // sectorId inclui os locais vinculados, como o filtro do protótipo.
  @Get()
  async list(@Headers() h: Hdrs, @Query('sectorId') sectorId?: string, @Query('type') type?: string, @Query('q') q?: string) {
    const tenantId = tenantOf(h);
    const where: Prisma.EquipmentWhereInput = { tenantId };
    const and: Prisma.EquipmentWhereInput[] = [];
    const ids = await scope(h);
    if (ids) and.push({ sectorId: { in: ids } });
    if (sectorId === 'none') where.sectorId = null;
    else if (sectorId) and.push({ OR: [{ sectorId }, { sector: { parentId: sectorId } }] });
    if (type) where.type = type;
    if (q) {
      const like = { contains: q, mode: 'insensitive' as const };
      and.push({ OR: [{ name: like }, { type: like }, { assetTag: like }, { serial: like }, { sector: { name: like } }] });
    }
    where.AND = and;
    return db.equipment.findMany({ where, orderBy: { name: 'asc' }, include: { sector: { include: { parent: true } } } });
  }

  // Usado pelo ticket-service para conferir o patrimônio do chamado. Devolve o mínimo: id e patrimônio.
  // Maiúsculas/minúsculas não importam (o cidadão digita "pat-00201").
  @Get('by-tag/:tag')
  async byTag(@Param('tag') tag: string, @Headers() h: Hdrs) {
    const tenantId = tenantOf(h);
    const e = await db.equipment.findFirst({ where: { tenantId, assetTag: { equals: tag.trim(), mode: 'insensitive' } }, select: { id: true, assetTag: true } });
    if (!e) notFound();
    await assertVisible(h, e.id);
    return e;
  }

  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) id: string, @Headers() h: Hdrs) {
    await assertVisible(h, id);
    return db.equipment.findFirst({ where: { tenantId: tenantOf(h), id }, include: { sector: true } });
  }

  @Get(':id/movements')
  async movements(@Param('id', ParseUUIDPipe) id: string, @Headers() h: Hdrs) {
    await assertVisible(h, id);
    return db.movement.findMany({ where: { tenantId: tenantOf(h), equipmentId: id }, orderBy: { at: 'desc' } });
  }

  @Post()
  async create(@Body() dto: CreateEquipmentDto, @Headers() h: Hdrs) {
    const tenantId = tenantOf(h);
    const toName = await sectorLabel(dto.sectorId, tenantId);
    if (dto.sectorId && !toName) throw new BadRequestException('Setor não encontrado.');
    return db.equipment.create({
      data: { ...dto, tenantId, assetTag: dto.assetTag || null, movements: { create: { fromName: null, toName, byName: byName(h) } } },
    });
  }

  // Mudou de local → registra a movimentação na mesma transação.
  @Patch(':id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateEquipmentDto, @Headers() h: Hdrs) {
    const tenantId = tenantOf(h);
    const current = await db.equipment.findFirst({ where: { tenantId, id } });
    if (!current) notFound();
    if (dto.sectorId && !(await db.sector.findFirst({ where: { tenantId, id: dto.sectorId } })))
      throw new BadRequestException('Setor não encontrado.');
    const data = dto.assetTag === '' ? { ...dto, assetTag: null } : dto;
    const moved = dto.sectorId !== undefined && (dto.sectorId ?? null) !== current.sectorId;
    if (!moved) return db.equipment.update({ where: { tenantId_id: { tenantId, id } }, data });
    const [fromName, toName] = await Promise.all([sectorLabel(current.sectorId, tenantId), sectorLabel(dto.sectorId, tenantId)]);
    return db.equipment.update({ where: { tenantId_id: { tenantId, id } }, data: { ...data, movements: { create: { fromName, toName, byName: byName(h) } } } });
  }

  @Delete(':id') @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string, @Headers() h: Hdrs) {
    await db.equipment.delete({ where: { tenantId_id: { tenantId: tenantOf(h), id } } });
  }
}

function notFound(): never {
  throw new NotFoundException('Registro não encontrado.');
}

// Hierarquia de dois níveis, como no protótipo: só setores principais podem ter locais.
async function assertParentIsRoot(parentId: string | null | undefined, tenantId: string) {
  if (!parentId) return;
  const parent = await db.sector.findFirst({ where: { id: parentId, tenantId } });
  if (!parent) throw new BadRequestException('Setor principal não encontrado.');
  if (parent.parentId) throw new BadRequestException('Locais só podem ser vinculados a um setor principal.');
}

@Module({ controllers: [HealthController, SectorsController, EquipmentController, UsersController, TenantsController, PasswordRecoveryController] })
export class AppModule {}

export async function createApp() {
  const app = await NestFactory.create(AppModule);
  app.use(httpMetrics);
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }));
  app.useGlobalFilters(new PrismaErrorFilter(app.getHttpAdapter()));
  return app;
}

async function bootstrap() {
  await seed(db);
  startMetricsServer();
  const app = await createApp();
  app.enableShutdownHooks();
  const stopMail = startPasswordMailDelivery(db);
  process.once('SIGTERM', stopMail);
  process.once('SIGINT', stopMail);
  await app.listen(process.env.PORT ?? 3000);
}
if (require.main === module) bootstrap();
