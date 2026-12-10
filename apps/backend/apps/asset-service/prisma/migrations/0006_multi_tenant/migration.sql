-- Defaults let the previous application version keep writing to the legacy municipality during blue-green rollout.
-- New application writes pass their tenant explicitly; remove these defaults only in a later contract migration.
ALTER TABLE "Sector" DROP CONSTRAINT "Sector_parentId_fkey";
ALTER TABLE "Equipment" DROP CONSTRAINT "Equipment_sectorId_fkey";
ALTER TABLE "User" DROP CONSTRAINT "User_sectorId_fkey";
ALTER TABLE "Movement" DROP CONSTRAINT "Movement_equipmentId_fkey";

DROP INDEX "Equipment_assetTag_key";

CREATE TABLE "Tenant" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Tenant_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "Sector" ADD COLUMN "tenantId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "Equipment" ADD COLUMN "tenantId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "User" ADD COLUMN "tenantId" TEXT DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "Movement" ADD COLUMN "tenantId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';

INSERT INTO "Tenant" ("id", "name", "slug")
SELECT '00000000-0000-4000-8000-000000000001', 'Prefeitura Municipal de Jacaraú', 'jacarau'
WHERE EXISTS (SELECT 1 FROM "Sector")
   OR EXISTS (SELECT 1 FROM "Equipment")
   OR EXISTS (SELECT 1 FROM "User")
   OR EXISTS (SELECT 1 FROM "Movement");

UPDATE "Sector" SET "tenantId" = '00000000-0000-4000-8000-000000000001';
UPDATE "Equipment" SET "tenantId" = '00000000-0000-4000-8000-000000000001';
UPDATE "User" SET "tenantId" = '00000000-0000-4000-8000-000000000001' WHERE "role" <> 'PLATFORM_ADMIN';
UPDATE "User" SET "tenantId" = NULL WHERE "role" = 'PLATFORM_ADMIN';
UPDATE "Movement" SET "tenantId" = '00000000-0000-4000-8000-000000000001';

CREATE UNIQUE INDEX "Tenant_slug_key" ON "Tenant"("slug");
CREATE INDEX "Sector_tenantId_name_idx" ON "Sector"("tenantId", "name");
CREATE UNIQUE INDEX "Sector_tenantId_id_key" ON "Sector"("tenantId", "id");
CREATE INDEX "Equipment_tenantId_name_idx" ON "Equipment"("tenantId", "name");
CREATE UNIQUE INDEX "Equipment_tenantId_id_key" ON "Equipment"("tenantId", "id");
CREATE UNIQUE INDEX "Equipment_tenantId_assetTag_key" ON "Equipment"("tenantId", "assetTag");
CREATE INDEX "User_tenantId_name_idx" ON "User"("tenantId", "name");
CREATE UNIQUE INDEX "User_tenantId_id_key" ON "User"("tenantId", "id");
CREATE INDEX "Movement_tenantId_equipmentId_at_idx" ON "Movement"("tenantId", "equipmentId", "at");

ALTER TABLE "Sector" ADD CONSTRAINT "Sector_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Sector" ADD CONSTRAINT "Sector_tenantId_parentId_fkey" FOREIGN KEY ("tenantId", "parentId") REFERENCES "Sector"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Equipment" ADD CONSTRAINT "Equipment_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Equipment" ADD CONSTRAINT "Equipment_tenantId_sectorId_fkey" FOREIGN KEY ("tenantId", "sectorId") REFERENCES "Sector"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "User" ADD CONSTRAINT "User_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "User" ADD CONSTRAINT "User_tenantId_sectorId_fkey" FOREIGN KEY ("tenantId", "sectorId") REFERENCES "Sector"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Movement" ADD CONSTRAINT "Movement_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Movement" ADD CONSTRAINT "Movement_tenantId_equipmentId_fkey" FOREIGN KEY ("tenantId", "equipmentId") REFERENCES "Equipment"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "User" ADD CONSTRAINT "User_tenant_role_check"
CHECK (
    ("role" = 'PLATFORM_ADMIN' AND "tenantId" IS NULL)
    OR ("role" IN ('TECNICO', 'RESPONSAVEL') AND "tenantId" IS NOT NULL)
);
