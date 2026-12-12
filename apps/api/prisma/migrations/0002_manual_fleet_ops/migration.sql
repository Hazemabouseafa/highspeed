-- =============================================================================
-- Migration: 0002_manual_fleet_ops
-- Target: PostgreSQL 16 + PostGIS 3.4 (Zero-Data-Loss Additive Migration)
-- Matches: apps/api/prisma/schema.prisma
-- =============================================================================

-- 1. Extend PostgreSQL "gps_source" enum additively (no DML referencing new values in same tx)
ALTER TYPE "gps_source" ADD VALUE IF NOT EXISTS 'MANUAL_ADMIN';
ALTER TYPE "gps_source" ADD VALUE IF NOT EXISTS 'MANUAL_DRIVER';

-- 2. Extend "vehicles" with manual telemetry provenance, Cairo zone label, and dispatch toggle
ALTER TABLE "vehicles"
    ADD COLUMN IF NOT EXISTS "position_source" "gps_source",
    ADD COLUMN IF NOT EXISTS "manual_zone_name_ar" VARCHAR(120),
    ADD COLUMN IF NOT EXISTS "is_manual_dispatch_enabled" BOOLEAN NOT NULL DEFAULT true;

-- 3. Allow manual GPS positions without a linked hardware device row
ALTER TABLE "gps_positions"
    ALTER COLUMN "device_id" DROP NOT NULL;

-- 4. Partial index for active manual-dispatch fleet lookups
CREATE INDEX IF NOT EXISTS "vehicles_status_manual_dispatch_idx"
    ON "vehicles"("status", "is_manual_dispatch_enabled")
    WHERE "archived_at" IS NULL;

-- 5. Idempotent RBAC permission backfill for existing databases upgrading to 0002
INSERT INTO "permissions" ("code", "resource", "action", "description")
VALUES (
    'driver:self:vehicle:update',
    'driver',
    'self:vehicle:update',
    'Update own assigned vehicle manual position or hub check-in'
)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."key" IN ('DRIVER', 'ADMIN')
  AND p."code" = 'driver:self:vehicle:update'
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
