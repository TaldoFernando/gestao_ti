-- Defaults let the previous application version keep writing to the legacy municipality during blue-green rollout.
-- New application writes pass their tenant explicitly; remove these defaults only in a later contract migration.
ALTER TABLE "TicketEvent" DROP CONSTRAINT "TicketEvent_ticketId_fkey";
ALTER TABLE "Attachment" DROP CONSTRAINT "Attachment_ticketId_fkey";

DROP INDEX "Ticket_protocol_key";
DROP INDEX "Ticket_status_createdAt_idx";
DROP INDEX "Ticket_equipmentId_createdAt_idx";
DROP INDEX "Outbox_publishedAt_createdAt_idx";

ALTER TABLE "Ticket" ADD COLUMN "tenantId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "Ticket" ADD COLUMN "tenantName" TEXT NOT NULL DEFAULT 'Prefeitura Municipal de Jacaraú';
ALTER TABLE "Ticket" ADD COLUMN "tenantSlug" TEXT NOT NULL DEFAULT 'jacarau';
ALTER TABLE "TicketEvent" ADD COLUMN "tenantId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "Attachment" ADD COLUMN "tenantId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "Outbox" ADD COLUMN "tenantId" TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';

UPDATE "Ticket"
SET "tenantId" = '00000000-0000-4000-8000-000000000001',
    "tenantName" = 'Prefeitura Municipal de Jacaraú',
    "tenantSlug" = 'jacarau';
UPDATE "TicketEvent" AS e
SET "tenantId" = t."tenantId"
FROM "Ticket" AS t
WHERE e."ticketId" = t."id";
UPDATE "Attachment" AS a
SET "tenantId" = t."tenantId"
FROM "Ticket" AS t
WHERE a."ticketId" = t."id";
UPDATE "Outbox"
SET "tenantId" = '00000000-0000-4000-8000-000000000001',
    "payload" = "payload" || jsonb_build_object(
        'tenantId', '00000000-0000-4000-8000-000000000001',
        'tenantSlug', 'jacarau',
        'tenantName', 'Prefeitura Municipal de Jacaraú'
    );

CREATE INDEX "Ticket_tenantId_status_createdAt_idx" ON "Ticket"("tenantId", "status", "createdAt");
CREATE INDEX "Ticket_tenantId_equipmentId_createdAt_idx" ON "Ticket"("tenantId", "equipmentId", "createdAt");
CREATE UNIQUE INDEX "Ticket_tenantId_id_key" ON "Ticket"("tenantId", "id");
CREATE UNIQUE INDEX "Ticket_tenantId_protocol_key" ON "Ticket"("tenantId", "protocol");
CREATE INDEX "Outbox_tenantId_publishedAt_createdAt_idx" ON "Outbox"("tenantId", "publishedAt", "createdAt");

ALTER TABLE "TicketEvent" ADD CONSTRAINT "TicketEvent_tenantId_ticketId_fkey" FOREIGN KEY ("tenantId", "ticketId") REFERENCES "Ticket"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Attachment" ADD CONSTRAINT "Attachment_tenantId_ticketId_fkey" FOREIGN KEY ("tenantId", "ticketId") REFERENCES "Ticket"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
