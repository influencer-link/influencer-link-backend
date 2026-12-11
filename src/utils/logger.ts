import pino from "pino";
import { envConfig } from "./env.js";

export const logger = pino({
  level: envConfig.DEBUG
    ? "debug"
    : envConfig.NODE_ENV === "production"
      ? "info"
      : "warn",
});
