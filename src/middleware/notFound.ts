import type { Request, Response, NextFunction } from "express";
import { AppError } from "../utils/appError.js";

export function notFound(_req: Request, _res: Response, next: NextFunction) {
  next(new AppError("Route not found", { statusCode: 404 }));
}
