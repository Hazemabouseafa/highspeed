import {
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Req,
  type RawBodyRequest,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  RequestContext,
  type RequestContextData,
} from '../../common/decorators/request-context.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { Public } from '../rbac/rbac.decorators';
import {
  webhookProviderParamSchema,
  type WebhookProcessResponseDto,
} from './payments.schemas';
import { PaymentsService } from './payments.service';

@Controller('webhooks/payments')
export class PaymentWebhooksController {
  constructor(@Inject(PaymentsService) private readonly paymentsService: PaymentsService) {}

  @Post(':providerKey')
  @Public()
  @HttpCode(HttpStatus.OK)
  handleProviderWebhook(
    @Param('providerKey', new ZodValidationPipe(webhookProviderParamSchema)) providerKey: string,
    @Req() req: RawBodyRequest<Request>,
    @RequestContext() reqCtx: RequestContextData,
  ): Promise<WebhookProcessResponseDto> {
    return this.paymentsService.processWebhook(providerKey, req.headers, req.rawBody, {
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      traceId: reqCtx.traceId,
    });
  }
}
