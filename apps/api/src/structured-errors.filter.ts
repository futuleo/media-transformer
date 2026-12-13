import { ArgumentsHost, Catch, HttpException, HttpStatus, Logger } from "@nestjs/common";
import { MediaCleanupError, ResourceInUseError } from "@media-transformer/core";
import type { Request, Response } from "express";
import type { ApiErrorDto } from "./dto.js";

@Catch()
export class StructuredErrorsFilter {
  private readonly logger = new Logger(StructuredErrorsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<Request>();
    const response = ctx.getResponse<Response>();
    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = "INTERNAL_ERROR";
    let message = "An unexpected error occurred";
    let details: Record<string, unknown> | undefined;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      code = this.httpCode(status);
      const responseBody = exception.getResponse();
      if (typeof responseBody === "string") {
        message = responseBody;
      } else if (typeof responseBody === "object") {
        const body = responseBody as {
          code?: string;
          message?: string | string[];
          error?: string;
          details?: Record<string, unknown>;
        };
        if (body.code) code = body.code;
        message = Array.isArray(body.message)
          ? body.message.join(", ")
          : (body.message ?? body.error ?? exception.message);
        if (Array.isArray(body.message)) details = { validationErrors: body.message };
        if (body.details) details = body.details;
      }
    } else if (exception instanceof ResourceInUseError) {
      status = HttpStatus.CONFLICT;
      code = exception.code;
      message = exception.message;
    } else if (exception instanceof MediaCleanupError) {
      code = exception.code;
      message = exception.message;
    } else if (exception instanceof Error) {
      message = exception.message;
      if (/unknown provider|provider/i.test(message)) {
        status = HttpStatus.BAD_GATEWAY;
        code = "PROVIDER_ERROR";
      }
    }

    if (status >= 500) this.logger.error(message);
    const body: ApiErrorDto = {
      error: {
        code,
        message,
        status,
        timestamp: new Date().toISOString(),
        path: request.originalUrl,
        ...(details ? { details } : {}),
      },
    };
    response.status(status).json(body);
  }

  private httpCode(status: number): string {
    const codes: Record<number, string> = {
      400: "BAD_REQUEST",
      404: "NOT_FOUND",
      409: "CONFLICT",
      502: "BAD_GATEWAY",
      503: "SERVICE_UNAVAILABLE",
    };
    return codes[status] ?? "HTTP_ERROR";
  }
}
