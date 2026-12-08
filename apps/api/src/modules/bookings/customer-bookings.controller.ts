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
  OptionalAuth,
  Public,
  RequirePermissions,
  Roles,
  type AuthenticatedUser,
} from '../rbac/rbac.decorators';
import {
  bookingIdParamSchema,
  cancelBookingBodySchema,
  createBookingBodySchema,
  listCustomerBookingsQuerySchema,
  quoteBookingBodySchema,
  type BookingQuoteResponseDto,
  type CancelBookingBodyInput,
  type CreateBookingBodyInput,
  type CustomerBookingDetailDto,
  type ListCustomerBookingsQuery,
  type PaginatedCustomerBookingsResponse,
  type QuoteBookingBodyInput,
} from './bookings.schemas';
import { BookingsService, type CancelBookingOutcome } from './bookings.service';
import { PricingService } from './pricing.service';

@Controller('bookings')
@Roles(UserRole.CUSTOMER, UserRole.ADMIN)
export class CustomerBookingsController {
  constructor(
    @Inject(BookingsService) private readonly bookingsService: BookingsService,
    @Inject(PricingService) private readonly pricingService: PricingService,
  ) {}

  @Post('quote')
  @Public()
  @OptionalAuth()
  @HttpCode(HttpStatus.OK)
  quoteBooking(
    @Body(new ZodValidationPipe(quoteBookingBodySchema)) body: QuoteBookingBodyInput,
  ): Promise<BookingQuoteResponseDto> {
    return this.pricingService.previewBookingQuote(body);
  }

  @Get('me')
  @RequirePermissions(PERMISSIONS.BOOKINGS_READ_OWN)
  listMyBookings(
    @Query(new ZodValidationPipe(listCustomerBookingsQuerySchema)) query: ListCustomerBookingsQuery,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PaginatedCustomerBookingsResponse> {
    return this.bookingsService.listCustomerBookings(user, query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.BOOKINGS_CREATE)
  async createBooking(
    @Headers('idempotency-key') idempotencyKey: string | string[] | undefined,
    @Body(new ZodValidationPipe(createBookingBodySchema)) body: CreateBookingBodyInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CustomerBookingDetailDto> {
    const outcome = await this.bookingsService.createBooking(user, body, idempotencyKey, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
    res.status(outcome.statusCode);
    return outcome.booking;
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.BOOKINGS_READ_OWN)
  getMyBooking(
    @Param('id', new ZodValidationPipe(bookingIdParamSchema)) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<CustomerBookingDetailDto> {
    return this.bookingsService.getCustomerBookingById(user, id, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.BOOKINGS_READ_OWN)
  cancelMyBooking(
    @Param('id', new ZodValidationPipe(bookingIdParamSchema)) id: string,
    @Body(new ZodValidationPipe(cancelBookingBodySchema)) body: CancelBookingBodyInput,
    @CurrentUser() user: AuthenticatedUser,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<CancelBookingOutcome> {
    return this.bookingsService.cancelCustomerBooking(user, id, body, {
      userId: user.id,
      actorRole: user.primaryRole,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }
}
