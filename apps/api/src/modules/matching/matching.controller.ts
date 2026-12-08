import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Put,
} from '@nestjs/common';
import type { MatchingWeights } from '@smart-fleet/shared/contracts/matching';
import { UserRole } from '@smart-fleet/shared/enums';
import {
  RequestContext,
  type RequestContextData,
} from '../../common/decorators/request-context.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { PERMISSIONS } from '../rbac/rbac.constants';
import {
  CurrentUser,
  OptionalAuth,
  Public,
  RequirePermissions,
  Roles,
  type AuthenticatedUser,
} from '../rbac/rbac.decorators';
import {
  matchingSearchSchema,
  updateMatchingWeightsSchema,
  type MatchingSearchInput,
  type MatchingSearchResponse,
  type UpdateMatchingWeightsInput,
} from './matching.schemas';
import { MatchingService } from './matching.service';

@Controller('matching')
export class MatchingController {
  constructor(
    @Inject(MatchingService) private readonly matchingService: MatchingService,
  ) {}

  @Public()
  @OptionalAuth()
  @Post('search')
  @HttpCode(HttpStatus.OK)
  search(
    @Body(new ZodValidationPipe(matchingSearchSchema)) body: MatchingSearchInput,
    @CurrentUser() user?: AuthenticatedUser,
  ): Promise<MatchingSearchResponse> {
    return this.matchingService.search(body, user);
  }
}

@Controller('admin/matching')
@Roles(UserRole.ADMIN)
export class AdminMatchingController {
  constructor(
    @Inject(MatchingService) private readonly matchingService: MatchingService,
  ) {}

  @Get('weights')
  @RequirePermissions(PERMISSIONS.SETTINGS_READ)
  getWeights(): Promise<MatchingWeights> {
    return this.matchingService.getMatchingWeights();
  }

  @Put('weights')
  @RequirePermissions(PERMISSIONS.SETTINGS_MANAGE)
  updateWeights(
    @Body(new ZodValidationPipe(updateMatchingWeightsSchema))
    body: UpdateMatchingWeightsInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<MatchingWeights> {
    return this.matchingService.updateMatchingWeights(body, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }
}
