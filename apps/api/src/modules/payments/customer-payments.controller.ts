import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { UserRole } from '@smart-fleet/shared/enums';
import type { Response } from 'express';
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
  confirmPaymentBodySchema,
  initiatePaymentBodySchema,
  paymentIdParamSchema,
  paymentStatusQuerySchema,
  type BookingPaymentStatusDto,
  type ConfirmPaymentBodyInput,
  type ConfirmPaymentResponseDto,
  type InitiatePaymentBodyInput,
  type PaymentStatusQuery,
} from './payments.schemas';
import { PaymentsService } from './payments.service';
import type { NormalizedPaymentIntent } from './payments.types';

@Controller()
@Roles(UserRole.CUSTOMER, UserRole.ADMIN)
export class CustomerPaymentsController {
  constructor(@Inject(PaymentsService) private readonly paymentsService: PaymentsService) {}

  @Post('bookings/:bookingId/payments')
  @RequirePermissions(PERMISSIONS.PAYMENTS_INITIATE)
  async initiateBookingPayment(
    @Param('bookingId', new ZodValidationPipe(bookingIdParamSchema)) bookingId: string,
    @Headers('idempotency-key') idempotencyKey: string | string[] | undefined,
    @Body(new ZodValidationPipe(initiatePaymentBodySchema)) body: InitiatePaymentBodyInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
    @Res({ passthrough: true }) res: Response,
  ): Promise<NormalizedPaymentIntent> {
    const outcome = await this.paymentsService.initiateBookingPayment(
      user,
      bookingId,
      body,
      idempotencyKey,
      {
        userId: user.id,
        actorRole: user.primaryRole,
        ipAddress: reqCtx.ipAddress,
        userAgent: reqCtx.userAgent,
        traceId: reqCtx.traceId,
      },
    );
    res.status(outcome.statusCode);
    return outcome.intent;
  }

  @Get('bookings/:bookingId/payment-status')
  @RequirePermissions(PERMISSIONS.PAYMENTS_READ_OWN)
  getBookingPaymentStatus(
    @Param('bookingId', new ZodValidationPipe(bookingIdParamSchema)) bookingId: string,
    @Query(new ZodValidationPipe(paymentStatusQuerySchema)) query: PaymentStatusQuery,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<BookingPaymentStatusDto> {
    return this.paymentsService.getBookingPaymentStatus(user, bookingId, query, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }

  @Post('payments/:id/confirm')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.PAYMENTS_INITIATE)
  confirmOnlinePayment(
    @Param('id', new ZodValidationPipe(paymentIdParamSchema)) id: string,
    @Body(new ZodValidationPipe(confirmPaymentBodySchema)) body: ConfirmPaymentBodyInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<ConfirmPaymentResponseDto> {
    return this.paymentsService.confirmOnlinePayment(user, id, body, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }
}
