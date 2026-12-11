import type { CorsOptions } from "cors";
import { envConfig } from "./env.js";

const localFrontendOrigins =
  envConfig.NODE_ENV === "development"
    ? ["http://localhost:3000", "http://localhost:3001"]
    : [];

const allowedFrontendOrigins = new Set([
  ...(envConfig.FRONTEND_URL ? [envConfig.FRONTEND_URL] : []),
  ...localFrontendOrigins,
  ...(envConfig.NODE_ENV !== "development" && !envConfig.FRONTEND_URL
    ? ["http://localhost:3000"]
    : []),
]);

export const frontendCorsOrigin: NonNullable<CorsOptions["origin"]> = (
  origin,
  callback,
) => {
  callback(null, !origin || allowedFrontendOrigins.has(origin));
};
