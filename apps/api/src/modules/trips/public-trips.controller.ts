import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { Public } from '../rbac/rbac.decorators';
import {
  searchPublicTripsQuerySchema,
  type PaginatedPublicTripsResponse,
  type SearchPublicTripsQuery,
} from './trips.schemas';
import { TripsService } from './trips.service';

@Controller('trips')
@Public()
export class PublicTripsController {
  constructor(@Inject(TripsService) private readonly tripsService: TripsService) {}

  @Get()
  searchPublicTrips(
    @Query(new ZodValidationPipe(searchPublicTripsQuerySchema)) query: SearchPublicTripsQuery,
  ): Promise<PaginatedPublicTripsResponse> {
    return this.tripsService.searchPublicTrips(query);
  }
}
