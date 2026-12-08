import type { Prisma } from '@prisma/client';
import type { UserRole } from '@smart-fleet/shared/enums';
import type { AuditService } from '../../modules/audit/audit.service';

export interface FleetAssignmentActorContext {
  userId?: string | null;
  actorRole?: UserRole | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  traceId?: string | null;
}

/**
 * Closes any active `VehicleAssignment` (`isCurrent = true`) matching `where` inside the same
 * transaction and records `VEHICLE_DRIVER_UNASSIGNED` in `AuditLog`.
 */
export async function closeActiveAssignmentInTx(
  tx: Prisma.TransactionClient,
  auditService: AuditService,
  where: { vehicleId: string } | { driverId: string },
  nowUtc: Date,
  actor: FleetAssignmentActorContext,
  reason: string,
): Promise<void> {
  const activeAssignment = await tx.vehicleAssignment.findFirst({
    where: { ...where, isCurrent: true },
  });
  if (!activeAssignment) {
    return;
  }

  // Preserve check constraint invariant unassigned_at >= assigned_at even on tight clock steps.
  const unassignedAt = new Date(
    Math.max(nowUtc.getTime(), activeAssignment.assignedAt.getTime()),
  );
  await tx.vehicleAssignment.updateMany({
    where: { ...where, isCurrent: true },
    data: {
      isCurrent: false,
      unassignedAt,
    },
  });

  await auditService.record(
    {
      actorUserId: actor.userId ?? null,
      actorRole: actor.actorRole ?? null,
      action: 'VEHICLE_DRIVER_UNASSIGNED',
      entityType: 'VehicleAssignment',
      entityId: activeAssignment.id,
      beforeState: {
        vehicleId: activeAssignment.vehicleId,
        driverId: activeAssignment.driverId,
        isCurrent: true,
      },
      afterState: {
        isCurrent: false,
        unassignedAt: unassignedAt.toISOString(),
        reason,
      },
      ipAddress: actor.ipAddress ?? null,
      userAgent: actor.userAgent ?? null,
      traceId: actor.traceId ?? null,
    },
    tx,
  );
}
