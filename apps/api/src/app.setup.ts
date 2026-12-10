import { ForbiddenException, Logger, ValidationPipe, VersioningType } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Reflector } from "@nestjs/core";
import { NestExpressApplication } from "@nestjs/platform-express";
import type { NextFunction, Request, Response } from "express";
import compression from "compression";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { ZodSerializerInterceptor } from "nestjs-zod";
import { DeprecationInterceptor } from "./common/http/deprecation.interceptor";
import { ResponseEtagInterceptor } from "./common/http/response-etag.interceptor";
import { CORS_REJECTION_MESSAGE } from "./common/errors/exception-mapper";
import {
  flattenValidationErrors,
  ValidationFailedException,
} from "./common/errors/validation-failed.exception";
import { AppValidationPipe } from "./common/validation/app-validation.pipe";
import { REQUEST_ID_HEADER, resolveRequestId } from "./common/logging/request-id";
import { runWithRequestContext } from "./common/logging/request-context";
import { httpMetricsMiddleware } from "./common/metrics/http-metrics.middleware";
import { MetricsService } from "./common/metrics/metrics.service";
import { InvalidJsonException } from "./common/errors/invalid-json.exception";
import { OriginGuard } from "./common/guards/origin.guard";
import { isAllowedOrigin } from "./common/security/allowed-origins";

const BODY_LIMIT = "100kb";

// The API only returns JSON, so the default policy denies everything. The Swagger UI
// (served under /api-docs and /api/docs/<audience>; off in production unless
// ENABLE_API_DOCS=true) needs inline scripts and styles, so only those paths get a relaxed policy.
const strictHeaders = helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" },
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'none'"],
      baseUri: ["'none'"],
      formAction: ["'none'"],
      frameAncestors: ["'none'"],
    },
  },
});
const docsHeaders = helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" },
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:"],
      frameAncestors: ["'none'"],
    },
  },
});
const DOCS_PATH = /^\/(?:api-docs|api\/docs)(?:\/|$)/;
const securityHeaders = (req: Request, res: Response, next: NextFunction) =>
  (DOCS_PATH.test(req.path) ? docsHeaders : strictHeaders)(req, res, next);

/**
 * Applies the middleware, pipes, filters, guards and CORS policy shared by the
 * production server and the integration tests, so tests exercise the same
 * request pipeline that runs in production.
 */
export function configureApp(app: NestExpressApplication): void {
  const config = app.get(ConfigService);
  const logger = new Logger("Cors");

  app.setGlobalPrefix("api", {
    exclude: ["health/(.*)", "webhooks/(.*)", "metrics"],
  });
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });

  const corsOrigin = (
    origin: string | undefined,
    callback: (error: Error | null, allow?: boolean) => void,
  ) => {
    if (!origin) return callback(null, true);

    if (isAllowedOrigin(origin, config)) {
      return callback(null, true);
    }

    logger.warn(`Blocked origin: ${origin}`);

    return callback(new ForbiddenException(CORS_REJECTION_MESSAGE));
  };

  app.set("trust proxy", config.get<number>("trustProxy") ?? 1);

  // Assign the request id before anything that can reject a request (CORS, body parsing),
  // so every response and log line is correlated. pino-http reuses `req.id`, and the async-local
  // context carries the same id to services, outbox rows, jobs and outbound provider calls.
  app.use((req: Request & { id?: string }, res: Response, next: NextFunction) => {
    const requestId = resolveRequestId(req.headers[REQUEST_ID_HEADER]);
    req.id = requestId;
    res.setHeader("X-Request-Id", requestId);
    runWithRequestContext({ requestId, ip: req.ip }, next);
  });

  // One observation per response, including requests rejected before routing.
  app.use(httpMetricsMiddleware(app.get(MetricsService)));

  app.use(securityHeaders);
  // Explicit body parsers: bounded size, and parser failures become typed errors
  // (Nest would otherwise reduce them to message-only exceptions).
  app.useBodyParser("json", { limit: BODY_LIMIT });
  app.useBodyParser("urlencoded", { extended: true, limit: BODY_LIMIT });
  app.use(
    (error: { type?: string } | undefined, _req: Request, _res: Response, next: NextFunction) => {
      next(error?.type === "entity.parse.failed" ? new InvalidJsonException() : error);
    },
  );
  app.use(compression());
  app.use(cookieParser());
  app.use((_req: unknown, res: any, next: () => void) => {
    res.header("Vary", "Origin");
    next();
  });

  app.useGlobalPipes(
    new AppValidationPipe(
      new ValidationPipe({
        whitelist: true,
        // No implicit conversion: it turns any object, and even the string "false", into `true` for
        // a boolean, and coerces objects to the text "[object Object]". DTOs that accept text input
        // (query strings, multipart forms) convert explicitly with @Transform.
        transform: true,
        exceptionFactory: (errors) =>
          new ValidationFailedException(flattenValidationErrors(errors)),
      }),
    ),
  );
  // Response headers: deprecation announcements, then entity tags over the serialised body, then the
  // Zod serialiser that produces that body.
  app.useGlobalInterceptors(
    new DeprecationInterceptor(app.get(Reflector)),
    new ResponseEtagInterceptor(app.get(Reflector)),
    new ZodSerializerInterceptor(app.get(Reflector)),
  );
  app.useGlobalGuards(new OriginGuard(config));

  app.enableCors({
    origin: corsOrigin,
    credentials: true,
    optionsSuccessStatus: 204,
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "Cookie",
      "X-Requested-With",
      "Idempotency-Key",
    ],
  });
}
