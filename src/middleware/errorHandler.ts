import type { NextFunction, Request, Response } from "express";
import { AppError } from "../utils/appError.js";
import { envConfig } from "../utils/env.js";
import { logger } from "../utils/logger.js";

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
) {
  const isProd = envConfig.NODE_ENV === "production";

  if (err instanceof AppError) {
    logger.warn(
      { err, statusCode: err.statusCode, details: err.details },
      "Operational application error handled.",
    );
    return res.status(err.statusCode).json({
      message: err.message,
      ...(err.details !== undefined ? { details: err.details } : {}),
      ...(isProd ? {} : { stack: err.stack }),
    });
  }

  const message = err instanceof Error ? err.message : "Internal server error";
  logger.error({ err }, "Unhandled error reached global error handler.");
  return res.status(500).json({
    message: isProd
      ? "Something went wrong. Please try again."
      : "Internal server error.",
    ...(isProd ? {} : { debugMessage: message }),
    ...(isProd ? {} : { stack: err instanceof Error ? err.stack : undefined }),
  });
}
