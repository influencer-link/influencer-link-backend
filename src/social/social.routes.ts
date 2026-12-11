import { Router } from "express";
import { requireAuth, requireInfluencer } from "../middleware/index.js";
import * as socialController from "./social.controller.js";
import * as metaController from "./meta/index.js";
import * as youtubeController from "./youtube/index.js";

export const socialRouter = Router();

socialRouter.get(
  "/me/overview",
  requireAuth,
  requireInfluencer,
  socialController.getMySocialOverview,
);
socialRouter.post(
  "/me/refresh",
  requireAuth,
  requireInfluencer,
  socialController.refreshMySocialData,
);
socialRouter.post(
  "/me/backfill",
  requireAuth,
  requireInfluencer,
  socialController.enqueueMySocialBackfill,
);
socialRouter.get(
  "/me/:platform",
  requireAuth,
  requireInfluencer,
  socialController.getMySocialAccountByPlatform,
);
socialRouter.delete(
  "/me/:platform",
  requireAuth,
  requireInfluencer,
  socialController.disconnectMySocialAccount,
);

// Meta social auth
socialRouter.get(
  "/meta/config",
  requireAuth,
  requireInfluencer,
  metaController.getMetaConfig,
);
socialRouter.get(
  "/meta/start",
  requireAuth,
  requireInfluencer,
  metaController.startMetaAuth,
);
socialRouter.get("/meta/callback", metaController.metaCallback);
socialRouter.get(
  "/meta/me/status",
  requireAuth,
  requireInfluencer,
  metaController.getMetaStatus,
);
socialRouter.post(
  "/meta/me/sync",
  requireAuth,
  requireInfluencer,
  metaController.syncMeta,
);

// YouTube social auth
socialRouter.get(
  "/youtube/config",
  requireAuth,
  requireInfluencer,
  youtubeController.getYouTubeConfig,
);
socialRouter.get(
  "/youtube/start",
  requireAuth,
  requireInfluencer,
  youtubeController.startYouTubeAuth,
);
socialRouter.get("/youtube/callback", youtubeController.youTubeCallback);
socialRouter.get(
  "/youtube/me/status",
  requireAuth,
  requireInfluencer,
  youtubeController.getYouTubeStatus,
);
socialRouter.post(
  "/youtube/me/sync",
  requireAuth,
  requireInfluencer,
  youtubeController.syncYouTube,
);
socialRouter.get(
  "/youtube/me/analytics",
  requireAuth,
  requireInfluencer,
  youtubeController.getYouTubeDetailedAnalytics,
);
socialRouter.get(
  "/youtube/me/analytics/export",
  requireAuth,
  requireInfluencer,
  youtubeController.exportYouTubeAnalytics,
);


socialRouter.get(
  "/meta/analytics",
  requireAuth,
  requireInfluencer,
  metaController.getMetaAnalytics,
);