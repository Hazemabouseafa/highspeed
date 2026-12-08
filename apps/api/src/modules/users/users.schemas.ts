import { USER_ROLES } from '@smart-fleet/shared/enums';
import { z } from 'zod';

export const USER_ACCOUNT_STATUSES = ['ACTIVE', 'SUSPENDED', 'ARCHIVED'] as const;

export const userIdParamSchema = z.string().uuid();

export const listUsersQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  role: z.enum(USER_ROLES).optional(),
  status: z.enum(USER_ACCOUNT_STATUSES).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;

export const updateUserStatusSchema = z.object({
  status: z.enum(USER_ACCOUNT_STATUSES),
  reason: z.string().trim().max(500).optional(),
});

export type UpdateUserStatusInput = z.infer<typeof updateUserStatusSchema>;
