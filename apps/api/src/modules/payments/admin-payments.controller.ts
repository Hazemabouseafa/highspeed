import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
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
  bookingIdParamSchema,
  collectCashBodySchema,
  listAdminPaymentsQuerySchema,
  paymentIdParamSchema,
  refundPaymentBodySchema,
  type AdminPaymentDetailDto,
  type CashCollectionOutcomeDto,
  type CollectCashBodyInput,
  type ListAdminPaymentsQuery,
  type PaginatedAdminPaymentsResponse,
  type RefundPaymentBodyInput,
  type RefundPaymentOutcomeDto,
} from './payments.schemas';
import { PaymentsService } from './payments.service';

@Controller('admin/payments')
@Roles(UserRole.ADMIN)
export class AdminPaymentsController {
  constructor(@Inject(PaymentsService) private readonly paymentsService: PaymentsService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.PAYMENTS_MANAGE)
  listPayments(
    @Query(new ZodValidationPipe(listAdminPaymentsQuerySchema)) query: ListAdminPaymentsQuery,
  ): Promise<PaginatedAdminPaymentsResponse> {
    return this.paymentsService.listAdminPayments(query);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.PAYMENTS_MANAGE)
  getPayment(
    @Param('id', new ZodValidationPipe(paymentIdParamSchema)) id: string,
  ): Promise<AdminPaymentDetailDto> {
    return this.paymentsService.getAdminPaymentById(id);
  }

  @Post(':bookingId/collect-cash')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.PAYMENTS_MANAGE)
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

  @Post(':paymentId/refund')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.PAYMENTS_MANAGE)
  refundPayment(
    @Param('paymentId', new ZodValidationPipe(paymentIdParamSchema)) paymentId: string,
    @Body(new ZodValidationPipe(refundPaymentBodySchema)) body: RefundPaymentBodyInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<RefundPaymentOutcomeDto> {
    return this.paymentsService.refundPayment(user, paymentId, body, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }
}
