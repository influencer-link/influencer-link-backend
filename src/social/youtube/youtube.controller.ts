import type { Request, Response } from "express";
import { envConfig } from "../../utils/env.js";
import { getPrisma } from "../../utils/prisma.js";
import {
  encodeState,
  decodeState,
  resolveRedirectUri,
  getAllowedRedirectUris,
  resolveRedirectUriByDevice,
} from "../social.utils.js";
import * as youtubeService from "./youtube.service.js";

function getRedirectAfterTarget(value: unknown, req: Request) {
  if (typeof value !== "string" || !value.trim()) {
    return "";
  }

  const raw = value.trim();
  if (raw.startsWith("/")) {
    const origin = req.get("origin")?.trim() || envConfig.APP_URL;
    try {
      return new URL(raw, origin).toString();
    } catch {
      throw new Error("Invalid redirectAfter URL.");
    }
  }

  try {
    return new URL(raw).toString();
  } catch {
    throw new Error("Invalid redirectAfter URL.");
  }
}

function buildFrontendRedirect(
  redirectAfter: string,
  status: "connected" | "failed",
  provider: "youtube",
  reason?: string,
) {
  if (!redirectAfter) {
    return "";
  }
  const url = new URL(redirectAfter);
  url.searchParams.set("status", status);
  url.searchParams.set("provider", provider);
  if (reason) {
    url.searchParams.set("reason", reason);
  }
  return url.toString();
}

export const getYouTubeConfig = (_req: Request, res: Response) => {
  const scopes = youtubeService.getGoogleScopes();

  res.status(200).json({
    status: "success",
    data: {
      provider: "youtube",
      clientIdConfigured:
        envConfig.GOOGLE_CLIENT_ID !== "replace-with-google-client-id",
      clientSecretConfigured:
        envConfig.GOOGLE_CLIENT_SECRET !== "replace-with-google-client-secret",
      defaultRedirectUri: envConfig.GOOGLE_REDIRECT_URI,
      redirectUrisByDevice: {
        web: envConfig.GOOGLE_WEB_REDIRECT_URI ?? null,
        app: envConfig.GOOGLE_APP_REDIRECT_URI ?? null,
      },
      allowedRedirectUris: getAllowedRedirectUris(
        envConfig.GOOGLE_REDIRECT_URI,
        envConfig.GOOGLE_ALLOWED_REDIRECT_URIS,
      ),
      scopes,
    },
  });
};

export const startYouTubeAuth = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  let redirectUri: string;
  let redirectAfter: string;
  try {
    redirectUri =
      typeof req.query.device === "string" && req.query.device.trim()
        ? resolveRedirectUriByDevice(req.query.device, {
            defaultRedirectUri: envConfig.GOOGLE_REDIRECT_URI,
            webRedirectUri: envConfig.GOOGLE_WEB_REDIRECT_URI,
            appRedirectUri: envConfig.GOOGLE_APP_REDIRECT_URI,
            allowedRedirectUrisCsv: envConfig.GOOGLE_ALLOWED_REDIRECT_URIS,
          })
        : resolveRedirectUri(
            req.query.redirectUri,
            envConfig.GOOGLE_REDIRECT_URI,
            envConfig.GOOGLE_ALLOWED_REDIRECT_URIS,
          );
    redirectAfter = getRedirectAfterTarget(req.query.redirectAfter, req);
  } catch (error) {
    return res.status(400).json({
      status: "error",
      message:
        error instanceof Error
          ? error.message
          : "Invalid redirectUri provided.",
    });
  }
  const scopes = youtubeService.getGoogleScopes();

  // Build signed state — NO database row created here
  const state = encodeState({
    userId,
    provider: "youtube",
    redirectUri,
    redirectAfter,
  });

  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", envConfig.GOOGLE_CLIENT_ID);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", scopes.join(" "));
  authUrl.searchParams.set("access_type", "offline");
  authUrl.searchParams.set("prompt", "consent");
  authUrl.searchParams.set("state", state);

  return res.status(200).json({
    status: "success",
    data: {
      authUrl: authUrl.toString(),
      redirectUri,
      scopes,
      userId,
    },
  });
};

export const youTubeCallback = async (req: Request, res: Response) => {
  const code = String(req.query.code ?? "").trim();
  const state = String(req.query.state ?? "").trim();
  const errorReason = String(req.query.error_description ?? "").trim();

  if (!state) {
    return res.status(400).json({
      status: "error",
      message: "state is required.",
    });
  }

  const decodedState = decodeState(state);
  if (!decodedState || decodedState.provider !== "youtube") {
    return res.status(400).json({
      status: "error",
      message: "Invalid or expired YouTube state payload.",
    });
  }

  const { userId, redirectUri: redirectUriFromState, redirectAfter } = decodedState;

  if (!code) {
    const reason = errorReason || "Google did not return an auth code.";
    const redirectUrl = buildFrontendRedirect(
      redirectAfter,
      "failed",
      "youtube",
      reason,
    );
    if (redirectUrl) {
      return res.redirect(302, redirectUrl);
    }

    return res.status(400).json({
      status: "error",
      message: reason,
    });
  }

  try {
    // Exchange code + fetch data + upsert into SocialAccount + YouTubeAccountDetail
    const syncResult = await youtubeService.syncYouTubeConnection(
      userId,
      code,
      redirectUriFromState,
    );

    const redirectUrl = buildFrontendRedirect(
      redirectAfter,
      "connected",
      "youtube",
    );
    if (redirectUrl) {
      return res.redirect(302, redirectUrl);
    }

    return res.status(200).json({
      status: "success",
      message: "YouTube account connected and synced.",
      data: {
        userId,
        account: syncResult.account,
        summary: syncResult.summary,
      },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "YouTube sync failed.";

    // Mark existing account as failed if one exists
    const prisma = await getPrisma();
    await prisma.socialAccount.upsert({
      where: {
        userId_platform: {
          userId,
          platform: "YOUTUBE",
        },
      },
      create: {
        userId,
        platform: "YOUTUBE",
        status: "FAILED",
        metadata: { syncError: message },
      },
      update: {
        status: "FAILED",
        metadata: { syncError: message },
      },
    });

    const redirectUrl = buildFrontendRedirect(
      redirectAfter,
      "failed",
      "youtube",
      message,
    );
    if (redirectUrl) {
      return res.redirect(302, redirectUrl);
    }

    return res.status(502).json({
      status: "error",
      message,
    });
  }
};

export const getYouTubeStatus = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const prisma = await getPrisma();

  const account = await prisma.socialAccount.findUnique({
    where: {
      userId_platform: {
        userId,
        platform: "YOUTUBE",
      },
    },
    include: {
      youtubeDetail: true,
    },
  });

  return res.status(200).json({
    status: "success",
    data: account,
  });
};

export const syncYouTube = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const prisma = await getPrisma();

  const account = await prisma.socialAccount.findUnique({
    where: {
      userId_platform: {
        userId,
        platform: "YOUTUBE",
      },
    },
  });

  if (!account || account.status !== "CONNECTED") {
    return res.status(404).json({
      status: "error",
      message: "No connected YouTube account found for this user.",
    });
  }

  try {
    const result = await youtubeService.refreshYouTubeConnection(account.id);

    return res.status(200).json({
      status: "success",
      message: "YouTube connection synced.",
      data: {
        summary: result.summary,
      },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "YouTube resync failed.";

    await prisma.socialAccount.update({
      where: { id: account.id },
      data: {
        status: "FAILED",
        metadata: { resyncError: message },
      },
    });

    return res.status(502).json({
      status: "error",
      message,
    });
  }
};

export const getYouTubeDetailedAnalytics = async (
  req: Request,
  res: Response,
) => {
  const userId = req.auth!.userId;
  try {
    const data = await youtubeService.fetchYouTubeDetailedAnalytics(userId, {
      startDate:
        typeof req.query.startDate === "string" ? req.query.startDate : undefined,
      endDate:
        typeof req.query.endDate === "string" ? req.query.endDate : undefined,
      country:
        typeof req.query.country === "string" ? req.query.country : undefined,
      trafficSource:
        typeof req.query.trafficSource === "string"
          ? req.query.trafficSource
          : undefined,
      videoId:
        typeof req.query.videoId === "string" ? req.query.videoId : undefined,
    });

    return res.status(200).json({
      status: "success",
      data,
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to fetch YouTube analytics.";
    return res.status(400).json({
      status: "error",
      message,
    });
  }
};

export const exportYouTubeAnalytics = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const format =
    typeof req.query.format === "string" && req.query.format.toLowerCase() === "json"
      ? "json"
      : "csv";

  try {
    const data = await youtubeService.fetchYouTubeDetailedAnalytics(userId, {
      startDate:
        typeof req.query.startDate === "string" ? req.query.startDate : undefined,
      endDate:
        typeof req.query.endDate === "string" ? req.query.endDate : undefined,
      country:
        typeof req.query.country === "string" ? req.query.country : undefined,
      trafficSource:
        typeof req.query.trafficSource === "string"
          ? req.query.trafficSource
          : undefined,
      videoId:
        typeof req.query.videoId === "string" ? req.query.videoId : undefined,
    });

    const filenameBase = `youtube-analytics-${data.dateRange.startDate}-to-${data.dateRange.endDate}`;

    if (format === "json") {
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${filenameBase}.json"`,
      );
      return res.status(200).send(JSON.stringify(data, null, 2));
    }

    const csv = youtubeService.buildYouTubeAnalyticsCsv(data);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${filenameBase}.csv"`,
    );
    return res.status(200).send(csv);
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to export YouTube analytics.";
    return res.status(400).json({
      status: "error",
      message,
    });
  }
};
