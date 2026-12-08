import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { Public } from '../rbac/rbac.decorators';
import {
  listPublicRoutesQuerySchema,
  routeIdParamSchema,
  type ListPublicRoutesQuery,
  type PaginatedPublicRoutesResponse,
  type PublicRouteDto,
} from './routes.schemas';
import { RoutesService } from './routes.service';

@Controller('routes')
@Public()
export class PublicRoutesController {
  constructor(@Inject(RoutesService) private readonly routesService: RoutesService) {}

  @Get()
  listPublicRoutes(
    @Query(new ZodValidationPipe(listPublicRoutesQuerySchema)) query: ListPublicRoutesQuery,
  ): Promise<PaginatedPublicRoutesResponse> {
    return this.routesService.listPublicRoutes(query);
  }

  @Get(':id')
  getPublicRoute(
    @Param('id', new ZodValidationPipe(routeIdParamSchema)) id: string,
  ): Promise<PublicRouteDto> {
    return this.routesService.getPublicRouteById(id);
  }
}
