import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { createProblemDetails } from '@pulsedesk/shared';
import type { Request, Response } from 'express';

@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    const correlationId =
      (request.headers['x-correlation-id'] as string | undefined) ?? 'cor_unknown';

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let title = 'Internal Server Error';
    let detail = 'An unexpected error occurred.';
    let code = 'INTERNAL_ERROR';
    let slug = 'internal-error';
    let retryAfterSec: number | null = null;
    let validationErrors: Array<{ path: string; message: string; code?: string }> = [];

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') {
        detail = body;
      } else if (typeof body === 'object' && body !== null) {
        const record = body as Record<string, unknown>;
        detail = typeof record.message === 'string' ? record.message : detail;
        code = typeof record.code === 'string' ? record.code : `HTTP_${status}`;
        if (typeof record.retryAfterSec === 'number') {
          retryAfterSec = record.retryAfterSec;
          response.setHeader('Retry-After', String(retryAfterSec));
        }
        if (Array.isArray(record.validationErrors)) {
          validationErrors = record.validationErrors as Array<{
            path: string;
            message: string;
            code?: string;
          }>;
        }
      }
      title = exception.name.replace(/Exception$/, '');
      slug = code.toLowerCase().replace(/_/g, '-');
    }

    const problem = createProblemDetails({
      status,
      title,
      detail,
      code,
      slug,
      correlationId,
      retryAfterSec,
      validationErrors,
    });

    response.status(status).type('application/problem+json').json(problem);
  }
}
