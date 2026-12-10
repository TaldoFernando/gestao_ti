// Executado no container asset-service contra o banco de teste do Compose.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('.prisma/asset');
const { importAssets, readAssets } = require('/app/dist/apps/asset-service/src/import-assets.js');
const db = new PrismaClient();
(async () => {
  const tenantSlug = process.env.ASSET_TENANT_SLUG;
  if (!tenantSlug) throw new Error('Defina ASSET_TENANT_SLUG para escolher a prefeitura de teste.');
  const tenant = await db.tenant.findUnique({ where: { slug: tenantSlug } });
  if (!tenant) throw new Error(`Prefeitura não encontrada: ${tenantSlug}`);
  const tag = `SMOKE-${randomUUID().slice(0, 12)}`;
  const root = `Importação smoke ${tag}`;
  const rows = readAssets(`assetTag;name;type;sector;sectorType;local;localType\n${tag};PC;Computador;${root};Secretaria;Sala;Departamento`);
  try {
    const preview = await importAssets(db, rows, tenant.id);
    assert.equal(preview.created, 1); assert.deepEqual(preview.errors, []);
    assert.equal(await db.equipment.count({ where: { tenantId: tenant.id, assetTag: tag } }), 0);
    assert.equal(await db.sector.count({ where: { tenantId: tenant.id, name: root } }), 0);
    const first = await importAssets(db, rows, tenant.id, true);
    assert.equal(first.created, 1); assert.deepEqual(first.errors, []);
    const repeat = await importAssets(db, rows, tenant.id, true);
    assert.equal(repeat.skipped, 1); assert.equal(repeat.created, 0);
    assert.equal(await db.equipment.count({ where: { tenantId: tenant.id, assetTag: tag } }), 1);
    const duplicate = await importAssets(db, [rows[0], rows[0]], tenant.id, true);
    assert.equal(duplicate.errors[0].line, 3);
    const conflict = await importAssets(db, [{ ...rows[0], name: 'Alterado' }], tenant.id, true);
    assert.match(conflict.errors[0].message, /dados diferentes/);
    const unknown = await importAssets(db, [{ ...rows[0], assetTag: `${tag}-2`, sector: `${root}-desconhecido`, sectorType: '' }], tenant.id, true);
    assert.match(unknown.errors[0].message, /desconhecido/);
    // Setor criado na transação de uma linha que falha também precisa ser revertido.
    const rollback = await importAssets(db, [{ ...rows[0], sector: `${root}-rollback` }], tenant.id, true);
    assert.equal(rollback.errors.length, 1);
    assert.equal(await db.sector.count({ where: { tenantId: tenant.id, name: `${root}-rollback` } }), 0);
    console.log('ok   importação: simulação, aplicação, repetição, duplicados, conflito e rollback');
  } finally {
    await db.equipment.deleteMany({ where: { tenantId: tenant.id, assetTag: { startsWith: tag } } });
    const roots = await db.sector.findMany({ where: { tenantId: tenant.id, name: { startsWith: root } } });
    await db.sector.deleteMany({ where: { tenantId: tenant.id, parentId: { in: roots.map((s) => s.id) } } });
    await db.sector.deleteMany({ where: { tenantId: tenant.id, id: { in: roots.map((s) => s.id) } } });
    await db.$disconnect();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
