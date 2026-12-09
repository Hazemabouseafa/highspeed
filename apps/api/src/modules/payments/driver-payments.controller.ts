import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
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
  bookingIdParamSchema,
  collectCashBodySchema,
  type CashCollectionOutcomeDto,
  type CollectCashBodyInput,
} from './payments.schemas';
import { PaymentsService } from './payments.service';

@Controller('driver/payments')
@Roles(UserRole.DRIVER)
export class DriverPaymentsController {
  constructor(@Inject(PaymentsService) private readonly paymentsService: PaymentsService) {}

  @Post(':bookingId/collect-cash')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.PAYMENTS_COLLECT_CASH)
  collectCash(
    @Param('bookingId', new ZodValidationPipe(bookingIdParamSchema)) bookingId: string,
    @Body(new ZodValidationPipe(collectCashBodySchema)) body: CollectCashBodyInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<CashCollectionOutcomeDto> {
    return this.paymentsService.collectCashPayment(user, bookingId, body, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }
}
