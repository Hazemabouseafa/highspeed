import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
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
  createPricingRuleSchema,
  listPricingRulesQuerySchema,
  pricingRuleIdParamSchema,
  updatePricingRuleSchema,
  type CreatePricingRuleInput,
  type ListPricingRulesQuery,
  type PaginatedPricingRulesResponse,
  type PricingRuleDto,
  type UpdatePricingRuleInput,
} from './bookings.schemas';
import { PricingService } from './pricing.service';

@Controller('admin/pricing-rules')
@Roles(UserRole.ADMIN)
export class AdminPricingController {
  constructor(@Inject(PricingService) private readonly pricingService: PricingService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.PRICING_READ)
  listPricingRules(
    @Query(new ZodValidationPipe(listPricingRulesQuerySchema)) query: ListPricingRulesQuery,
  ): Promise<PaginatedPricingRulesResponse> {
    return this.pricingService.listRules(query);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.PRICING_READ)
  getPricingRule(
    @Param('id', new ZodValidationPipe(pricingRuleIdParamSchema)) id: string,
  ): Promise<PricingRuleDto> {
    return this.pricingService.getRuleById(id);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.PRICING_MANAGE)
  createPricingRule(
    @Body(new ZodValidationPipe(createPricingRuleSchema)) body: CreatePricingRuleInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<PricingRuleDto> {
    return this.pricingService.createRule(body, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.PRICING_MANAGE)
  updatePricingRule(
    @Param('id', new ZodValidationPipe(pricingRuleIdParamSchema)) id: string,
    @Body(new ZodValidationPipe(updatePricingRuleSchema)) body: UpdatePricingRuleInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<PricingRuleDto> {
    return this.pricingService.updateRule(id, body, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }
}
