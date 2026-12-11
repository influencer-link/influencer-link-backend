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
import * as metaService from "./meta.service.js";
import { logger } from "../../utils/index.js";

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
  provider: "meta",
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

export const getMetaConfig = (_req: Request, res: Response) => {
  const scopes = metaService.getMetaScopes();

  res.status(200).json({
    status: "success",
    data: {
      provider: "meta",
      appIdConfigured: envConfig.META_APP_ID !== "replace-with-meta-app-id",
      appSecretConfigured:
        envConfig.META_APP_SECRET !== "replace-with-meta-app-secret",
      defaultRedirectUri: envConfig.META_REDIRECT_URI,
      redirectUrisByDevice: {
        web: envConfig.META_WEB_REDIRECT_URI ?? null,
        app: envConfig.META_APP_REDIRECT_URI ?? null,
      },
      allowedRedirectUris: getAllowedRedirectUris(
        envConfig.META_REDIRECT_URI,
        envConfig.META_ALLOWED_REDIRECT_URIS,
      ),
      apiVersion: envConfig.META_API_VERSION,
      scopes,
    },
  });
};

export const startMetaAuth = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  let redirectUri: string;
  let redirectAfter: string;
  try {
    redirectUri =
      typeof req.query.device === "string" && req.query.device.trim()
        ? resolveRedirectUriByDevice(req.query.device, {
            defaultRedirectUri: envConfig.META_REDIRECT_URI,
            webRedirectUri: envConfig.META_WEB_REDIRECT_URI,
            appRedirectUri: envConfig.META_APP_REDIRECT_URI,
            allowedRedirectUrisCsv: envConfig.META_ALLOWED_REDIRECT_URIS,
          })
        : resolveRedirectUri(
            req.query.redirectUri,
            envConfig.META_REDIRECT_URI,
            envConfig.META_ALLOWED_REDIRECT_URIS,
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
  const scopes = metaService.getMetaScopes();

  // Build signed state — NO database row created here
  const state = encodeState({
    userId,
    provider: "meta",
    redirectUri,
    redirectAfter,
  });

  const authUrl = new URL(
    `https://www.facebook.com/${envConfig.META_API_VERSION}/dialog/oauth`,
  );
  authUrl.searchParams.set("client_id", envConfig.META_APP_ID);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("scope", scopes.join(","));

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

export const metaCallback = async (req: Request, res: Response) => {
  const code = String(req.query.code ?? "").trim();
  const state = String(req.query.state ?? "").trim();
  const errorReason = String(req.query.error_reason ?? "").trim();

  if (!state) {
    return res.status(400).json({
      status: "error",
      message: "state is required.",
    });
  }

  const decodedState = decodeState(state);
  if (!decodedState || decodedState.provider !== "meta") {
    return res.status(400).json({
      status: "error",
      message: "Invalid or expired Meta state payload.",
    });
  }

  const { userId, redirectUri: redirectUriFromState, redirectAfter } = decodedState;

  if (!code) {
    const reason = errorReason || "Facebook did not return an auth code.";
    const redirectUrl = buildFrontendRedirect(
      redirectAfter,
      "failed",
      "meta",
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
    // Exchange code + fetch data + upsert into SocialAccount + MetaAccountDetail
    const syncResult = await metaService.syncMetaConnection(
      userId,
      code,
      redirectUriFromState,
    );

    const redirectUrl = buildFrontendRedirect(
      redirectAfter,
      "connected",
      "meta",
    );
    if (redirectUrl) {
      return res.redirect(302, redirectUrl);
    }

    return res.status(200).json({
      status: "success",
      message: "Meta account connected and synced.",
      data: {
        userId,
        account: syncResult.accounts,
        summary: syncResult.summary,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Meta sync failed.";
    logger.error(
    { err: error, userId },
    "Meta OAuth callback sync failed",
  );
    // Mark existing account as failed if one exists
    const prisma = await getPrisma();
    await prisma.socialAccount.upsert({
      where: {
        userId_platform: {
          userId,
          platform: "INSTAGRAM",
        },
      },
      create: {
        userId,
        platform: "INSTAGRAM",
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
      "meta",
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

export const getMetaStatus = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const prisma = await getPrisma();

  const account = await prisma.socialAccount.findUnique({
    where: {
      userId_platform: {
        userId,
        platform: "INSTAGRAM",
      },
    },
    select: {
      id: true,
      providerAccountId: true,
      scopes: true,
      followersCount: true,
      mediaCount: true,
      connectedAt: true,
      lastSyncAt: true,
      platform: true,
      status: true,
      metaDetail: {
        select: {
          fbUserId: true,
          pageId: true,
          pageName: true,
          instagramAccountId: true,
          instagramHandle: true,
          instagramName: true,
          accountType: true,
          isBusinessAccount: true,
          isCreatorAccount: true,
          canReadInsights: true,
          latestMedia: true,
        },
      },
    },
  });

  return res.status(200).json({
    status: "success",
    data: account,
  });
};

export const syncMeta = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const prisma = await getPrisma();

  const account = await prisma.socialAccount.findUnique({
    where: {
      userId_platform: {
        userId,
        platform: "INSTAGRAM",
      },
    },
  });

  if (!account || account.status !== "CONNECTED") {
    return res.status(404).json({
      status: "error",
      message: "No connected Meta account found for this user.",
    });
  }

  try {
    const result = await metaService.refreshMetaConnection(account.id);

    return res.status(200).json({
      status: "success",
      message: "Meta connection synced.",
      data: {
        summary: result?.summary,
      },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Meta resync failed.";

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

export const getMetaAnalytics = async (req: Request, res: Response) => {
  const queryDate = (key: string) => {
    const value = req.query[key];
    return typeof value === "string" ? value : null;
  };
  const today = new Date();
  const defaultUntil = today.toISOString().slice(0, 10);
  const defaultSinceDate = new Date(today);
  defaultSinceDate.setUTCDate(defaultSinceDate.getUTCDate() - 29);
  const since = queryDate("since") ?? defaultSinceDate.toISOString().slice(0, 10);
  const until = queryDate("until") ?? defaultUntil;
  const isValidDate = (value: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`)) &&
    new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;

  if (!isValidDate(since) || !isValidDate(until) || since > until) {
    return res.status(400).json({
      status: "error",
      message: "since and until must be valid dates in YYYY-MM-DD format, with since not after until.",
    });
  }
  const dayCount = Math.floor(
    (Date.parse(`${until}T00:00:00.000Z`) - Date.parse(`${since}T00:00:00.000Z`)) /
      86_400_000,
  ) + 1;
  if (dayCount > 90) {
    return res.status(400).json({
      status: "error",
      message: "Meta Page Insights supports date ranges of at most 90 days.",
    });
  }

  try {
    const data = await metaService.fetchAllMetaAnalytics(
      req.auth!.userId,
      { since, until },
    );

    return res.status(200).json({
      status: "success",
      data,
    });
  } catch (error) {
    logger.error({ err: error, userId: req.auth!.userId }, "Meta analytics request failed.");
    return res.status(502).json({
      status: "error",
      message: "Meta analytics could not be loaded. Please try again.",
    });
  }
};
