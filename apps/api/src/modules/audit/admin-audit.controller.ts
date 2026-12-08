import { Controller, Get, Inject, Query } from '@nestjs/common';
import { UserRole } from '@smart-fleet/shared/enums';
import { z } from 'zod';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { PERMISSIONS } from '../rbac/rbac.constants';
import { RequirePermissions, Roles } from '../rbac/rbac.decorators';
import {
  AuditService,
  type PaginatedAuditLogsResponse,
} from './audit.service';

const listAuditLogsQuerySchema = z.object({
  action: z.string().trim().min(1).max(120).optional(),
  entityType: z.string().trim().min(1).max(80).optional(),
  actorUserId: z.string().uuid().optional(),
  entityId: z.string().trim().min(1).max(120).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

type ListAuditLogsQuery = z.infer<typeof listAuditLogsQuerySchema>;

@Controller('admin/audit-logs')
@Roles(UserRole.ADMIN)
@RequirePermissions(PERMISSIONS.AUDIT_READ)
export class AdminAuditController {
  constructor(@Inject(AuditService) private readonly auditService: AuditService) {}

  @Get()
  listAuditLogs(
    @Query(new ZodValidationPipe(listAuditLogsQuerySchema)) query: ListAuditLogsQuery,
  ): Promise<PaginatedAuditLogsResponse> {
    return this.auditService.queryLogs(query);
  }
}
