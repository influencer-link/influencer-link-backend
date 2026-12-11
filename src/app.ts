import express, { type Request, type Response } from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import { apiRouter } from "./routes/index.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { notFound } from "./middleware/notFound.js";
import { envConfig } from "./utils/env.js";
import { frontendCorsOrigin } from "./utils/cors.js";

const app = express();

app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ limit: "10mb", extended: true }));
app.use(
  cors({
    origin: frontendCorsOrigin,
    credentials: true,
  }),
);
app.use(helmet());
app.use(morgan("dev"));

app.get("/", (req: Request, res: Response) => {
  res.json({ message: "BrandLead API running" });
});

app.get("/health", (_req: Request, res: Response) => {
  res.json({ status: "ok", service: "influencehub-api" });
});

app.get("/api/meta/version", (_req: Request, res: Response) => {
  res.json({
    status: "success",
    data: {
      name: "influencehub-api",
      version: process.env.npm_package_version ?? "1.0.0",
    },
  });
});

app.use("/api", apiRouter);

app.use(notFound);
app.use(errorHandler);

export default app;
