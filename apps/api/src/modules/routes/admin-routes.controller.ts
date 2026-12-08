import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { UserRole } from '@smart-fleet/shared/enums';
import {
  RequestContext,
  type RequestContextData,
} from '../../common/decorators/request-context.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { PERMISSIONS } from '../rbac/rbac.constants';
import {
  CurrentUser,
  RequirePermissions,
  Roles,
  type AuthenticatedUser,
} from '../rbac/rbac.decorators';
import {
  archiveRouteSchema,
  createRouteSchema,
  listAdminRoutesQuerySchema,
  replaceRouteStopsSchema,
  routeIdParamSchema,
  updateRouteSchema,
  type AdminRouteDto,
  type ArchiveRouteInput,
  type CreateRouteInput,
  type ListAdminRoutesQuery,
  type PaginatedAdminRoutesResponse,
  type ReplaceRouteStopsInput,
  type UpdateRouteInput,
} from './routes.schemas';
import { RoutesService } from './routes.service';

@Controller('admin/routes')
@Roles(UserRole.ADMIN)
export class AdminRoutesController {
  constructor(@Inject(RoutesService) private readonly routesService: RoutesService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.ROUTES_READ)
  listRoutes(
    @Query(new ZodValidationPipe(listAdminRoutesQuerySchema)) query: ListAdminRoutesQuery,
  ): Promise<PaginatedAdminRoutesResponse> {
    return this.routesService.listAdminRoutes(query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.ROUTES_MANAGE)
  createRoute(
    @Body(new ZodValidationPipe(createRouteSchema)) body: CreateRouteInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<AdminRouteDto> {
    return this.routesService.createRoute(body, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.ROUTES_READ)
  getRoute(
    @Param('id', new ZodValidationPipe(routeIdParamSchema)) id: string,
  ): Promise<AdminRouteDto> {
    return this.routesService.getAdminRouteById(id);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.ROUTES_MANAGE)
  updateRoute(
    @Param('id', new ZodValidationPipe(routeIdParamSchema)) id: string,
    @Body(new ZodValidationPipe(updateRouteSchema)) body: UpdateRouteInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<AdminRouteDto> {
    return this.routesService.updateRoute(id, body, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }

  @Put(':id/stops')
  @RequirePermissions(PERMISSIONS.ROUTES_MANAGE)
  replaceRouteStops(
    @Param('id', new ZodValidationPipe(routeIdParamSchema)) id: string,
    @Body(new ZodValidationPipe(replaceRouteStopsSchema)) body: ReplaceRouteStopsInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<AdminRouteDto> {
    return this.routesService.replaceRouteStops(id, body, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.ROUTES_MANAGE)
  archiveRoute(
    @Param('id', new ZodValidationPipe(routeIdParamSchema)) id: string,
    @Body(new ZodValidationPipe(archiveRouteSchema)) body: ArchiveRouteInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<AdminRouteDto> {
    return this.routesService.updateRoute(
      id,
      { archive: true, isActive: false, ...(body.reason ? { reason: body.reason } : {}) },
      {
        userId: user.id,
        actorRole: user.primaryRole,
        ipAddress: reqCtx.ipAddress,
        userAgent: reqCtx.userAgent,
        traceId: reqCtx.traceId,
      },
    );
  }
}
