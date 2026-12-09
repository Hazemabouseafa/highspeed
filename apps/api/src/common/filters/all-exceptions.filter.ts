import {
  Catch,
  HttpException,
  HttpStatus,
  Inject,
  Logger,
  Optional,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import type { AppEnv } from '../../config/env';
import { extractTraceId } from '../decorators/request-context.decorator';
import { redactSensitiveData, redactSensitiveText } from '../utils/redact';

interface HttpExceptionPayload {
  errorCode?: string;
  message?: string | string[];
  details?: unknown;
}

const DEFAULT_ERROR_CODES: Record<number, string> = {
  [HttpStatus.BAD_REQUEST]: 'BAD_REQUEST',
  [HttpStatus.UNAUTHORIZED]: 'UNAUTHORIZED',
  [HttpStatus.FORBIDDEN]: 'FORBIDDEN',
  [HttpStatus.NOT_FOUND]: 'NOT_FOUND',
  [HttpStatus.CONFLICT]: 'CONFLICT',
  [HttpStatus.UNPROCESSABLE_ENTITY]: 'UNPROCESSABLE_ENTITY',
  [HttpStatus.TOO_MANY_REQUESTS]: 'RATE_LIMIT_EXCEEDED',
  [HttpStatus.SERVICE_UNAVAILABLE]: 'SERVICE_UNAVAILABLE',
};

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  constructor(
    @Optional()
    @Inject(ConfigService)
    private readonly configService?: ConfigService<AppEnv>,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();

    const traceId = extractTraceId(req);
    const timestamp = new Date().toISOString();
    const isProduction =
      (this.configService?.get('nodeEnv', { infer: true }) ?? process.env.NODE_ENV) ===
      'production';

    let statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
    let errorCode = 'INTERNAL_SERVER_ERROR';
    let message = 'حدث خطأ داخلي في الخادم';
    let details: unknown;

    if (exception instanceof HttpException) {
      statusCode = exception.getStatus();
      const rawResponse = exception.getResponse();
      const payload: HttpExceptionPayload =
        typeof rawResponse === 'string'
          ? { message: rawResponse }
          : rawResponse !== null && typeof rawResponse === 'object'
            ? (rawResponse as HttpExceptionPayload)
            : {};

      errorCode =
        typeof payload.errorCode === 'string' && payload.errorCode.length > 0
          ? payload.errorCode
          : (DEFAULT_ERROR_CODES[statusCode] ??
            (statusCode >= 500 ? 'INTERNAL_SERVER_ERROR' : 'HTTP_ERROR'));

      if (statusCode >= 500) {
        message =
          statusCode === HttpStatus.SERVICE_UNAVAILABLE
            ? 'الخدمة غير متاحة حالياً'
            : 'حدث خطأ داخلي في الخادم';
      } else {
        const rawMessage = Array.isArray(payload.message)
          ? payload.message.join('; ')
          : payload.message;
        const extraSecrets = this.getConfiguredSecrets();
        message =
          typeof rawMessage === 'string' && rawMessage.trim().length > 0
            ? redactSensitiveText(rawMessage, extraSecrets)
            : redactSensitiveText(exception.message, extraSecrets);
        if (payload.details !== undefined) {
          details = redactSensitiveData(payload.details);
        }
      }
    } else {
      const extraSecrets = this.getConfiguredSecrets();
      const rawMessage =
        exception instanceof Error ? exception.message : 'Unexpected non-error exception';
      const sanitizedLogMessage = redactSensitiveText(rawMessage, extraSecrets);
      const safeRequestTarget = redactSensitiveText(
        req.originalUrl || req.url || req.path || '/',
        extraSecrets,
      );
      this.logger.error(
        `[${traceId}] Unhandled exception on ${req.method} ${safeRequestTarget}: ${sanitizedLogMessage}`,
        isProduction || !(exception instanceof Error) || !exception.stack
          ? undefined
          : redactSensitiveText(exception.stack, extraSecrets),
      );
    }

    const body: Record<string, unknown> = {
      statusCode,
      errorCode,
      message,
      traceId,
      timestamp,
    };
    if (details !== undefined && statusCode < 500) {
      body.details = details;
    }

    res.status(statusCode).json(body);
  }

  private getConfiguredSecrets(): Array<string | undefined> {
    const read = (cfgKey: keyof AppEnv, envKey: string): string | undefined => {
      const fromConfig = this.configService?.get(cfgKey, { infer: true });
      if (typeof fromConfig === 'string' && fromConfig.trim().length > 0) {
        return fromConfig.trim();
      }
      const fromEnv = process.env[envKey];
      return typeof fromEnv === 'string' && fromEnv.trim().length > 0 ? fromEnv.trim() : undefined;
    };

    return [
      read('googleMapsServerApiKey', 'GOOGLE_MAPS_SERVER_API_KEY'),
      read('itrackApiKey', 'ITRACK_API_KEY'),
      read('itrackPassword', 'ITRACK_PASSWORD'),
      read('itrackWebhookSecret', 'ITRACK_WEBHOOK_SECRET'),
      read('paymentWebhookSecret', 'PAYMENT_WEBHOOK_SECRET'),
    ];
  }
}
