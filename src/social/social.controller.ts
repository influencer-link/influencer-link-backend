import type { Request, Response } from "express";
import { getPrisma } from "../utils/prisma.js";
import * as metaService from "./meta/meta.service.js";
import * as youtubeService from "./youtube/youtube.service.js";
import { enqueueSocialBackfillDays } from "./oci-queue.service.js";

export const getMySocialOverview = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const prisma = await getPrisma();

  const accounts = await prisma.socialAccount.findMany({
    where: { userId, status: { not: "REVOKED" } },
    include: {
      metaDetail: true,
      youtubeDetail: true,
    },
    orderBy: { createdAt: "desc" },
  });

  const providers = accounts.map((account) => {
    if (account.platform === "INSTAGRAM" || account.platform === "FACEBOOK") {
      const meta = account.metaDetail;
      return {
        platform: account.platform,
        status: account.status,
        providerAccountId: account.providerAccountId,
        followersCount: account.followersCount,
        mediaCount: account.mediaCount,
        connectedAt: account.connectedAt,
        lastSyncAt: account.lastSyncAt,
        detail: meta
          ? {
              pageName: meta.pageName,
              instagramHandle: meta.instagramHandle,
              instagramName: meta.instagramName,
              accountType: meta.accountType,
              isBusinessAccount: meta.isBusinessAccount,
              isCreatorAccount: meta.isCreatorAccount,
              canReadInsights: meta.canReadInsights,
              latestMedia: meta.latestMedia ?? [],
            }
          : null,
      };
    }

    if (account.platform === "YOUTUBE") {
      const yt = account.youtubeDetail;
      const metadata = (yt?.metadata ?? null) as
        | {
            channelInfo?: unknown;
            performance?: unknown;
            demographics?: unknown;
            channelAnalytics?: unknown;
            contentBreakdown?: unknown;
            topVideosLast30Days?: unknown;
          }
        | null;
      return {
        platform: account.platform,
        status: account.status,
        providerAccountId: account.providerAccountId,
        followersCount: account.followersCount,
        mediaCount: account.mediaCount,
        connectedAt: account.connectedAt,
        lastSyncAt: account.lastSyncAt,
        detail: yt
          ? {
              channelId: yt.channelId,
              channelTitle: yt.channelTitle,
              channelCustomUrl: yt.channelCustomUrl,
              channelDescription: yt.channelDescription,
              channelBannerUrl: yt.channelBannerUrl,
              channelCountry: yt.channelCountry,
              subscriberCount: yt.subscriberCount,
              videoCount: yt.videoCount,
              totalViewCount: yt.totalViewCount,
              topicCategories: yt.topicCategories,
              latestVideos: yt.latestVideos ?? [],
              channelInfo: metadata?.channelInfo ?? null,
              performance: metadata?.performance ?? null,
              demographics: metadata?.demographics ?? null,
              channelAnalytics: metadata?.channelAnalytics ?? null,
              contentBreakdown: metadata?.contentBreakdown ?? null,
              topVideosLast30Days: metadata?.topVideosLast30Days ?? null,
            }
          : null,
      };
    }

    // Generic fallback for future platforms (TikTok, etc.)
    return {
      platform: account.platform,
      status: account.status,
      providerAccountId: account.providerAccountId,
      followersCount: account.followersCount,
      mediaCount: account.mediaCount,
      connectedAt: account.connectedAt,
      lastSyncAt: account.lastSyncAt,
      detail: null,
    };
  });

  return res.status(200).json({
    status: "success",
    data: {
      providers,
    },
  });
};

export const refreshMySocialData = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const prisma = await getPrisma();

  const accounts = await prisma.socialAccount.findMany({
    where: {
      userId,
      status: "CONNECTED",
    },
    orderBy: {
      createdAt: "desc",
    },
  });

  const refreshed: Array<{ platform: string; summary: unknown }> = [];
  const failed: Array<{ platform: string; error: string }> = [];

  for (const account of accounts) {
    if (account.platform === "INSTAGRAM" || account.platform === "FACEBOOK") {
      try {
        const result = await metaService.refreshMetaConnection(account.id);
        refreshed.push({ platform: account.platform, summary: result?.summary });
      } catch (error) {
        failed.push({
          platform: account.platform,
          error: error instanceof Error ? error.message : "Meta refresh failed.",
        });
      }
    }

    if (account.platform === "YOUTUBE") {
      try {
        const result = await youtubeService.refreshYouTubeConnection(account.id);
        refreshed.push({ platform: "YOUTUBE", summary: result.summary });
      } catch (error) {
        failed.push({
          platform: "YOUTUBE",
          error:
            error instanceof Error ? error.message : "YouTube refresh failed.",
        });
      }
    }
  }

  return res.status(200).json({
    status: failed.length > 0 ? "partial_success" : "success",
    message:
      refreshed.length > 0
        ? "Social data refresh completed."
        : "No connected social accounts found to refresh.",
    data: {
      refreshed,
      failed,
    },
  });
};

export const getMySocialAccountByPlatform = async (
  req: Request,
  res: Response,
) => {
  const userId = req.auth!.userId;
  const platform = String(req.params.platform ?? "").trim().toUpperCase();
  if (!platform) {
    return res.status(400).json({ status: "error", message: "platform is required." });
  }
  if (platform !== "INSTAGRAM" && platform !== "FACEBOOK" && platform !== "YOUTUBE") {
    return res.status(400).json({ status: "error", message: "Invalid platform. Must be INSTAGRAM, FACEBOOK or YOUTUBE." });
  }

  const prisma = await getPrisma();
  const account = await prisma.socialAccount.findUnique({
    where: {
      userId_platform: {
        userId,
        platform: platform as "INSTAGRAM" | "FACEBOOK" | "YOUTUBE",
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
      youtubeDetail: {
        select: {
          channelId: true,
          channelTitle: true,
          channelCustomUrl: true,
          channelDescription: true,
          channelBannerUrl: true,
          channelCountry: true,
          channelPublishedAt: true,
          subscriberCount: true,
          videoCount: true,
          totalViewCount: true,
          topicCategories: true,
          latestVideos: true,
        },
      },
    },
  });

  if (!account) {
    return res
      .status(404)
      .json({ status: "error", message: "Social account not found." });
  }

  return res.status(200).json({
    status: "success",
    data: { account },
  });
};

export const disconnectMySocialAccount = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const platform = String(req.params.platform ?? "").trim().toUpperCase();
  if (!platform) {
    return res.status(400).json({ status: "error", message: "platform is required." });
  }
  if (platform !== "INSTAGRAM" && platform !== "FACEBOOK" && platform !== "YOUTUBE" && platform !== "META") {
    return res.status(400).json({ status: "error", message: "Invalid platform. Must be META, INSTAGRAM, FACEBOOK or YOUTUBE." });
  }

  const prisma = await getPrisma();
  const platforms = platform === "META" ? ["FACEBOOK", "INSTAGRAM"] : [platform];
  const accounts = await prisma.socialAccount.findMany({
    where: {
      userId,
      platform: { in: platforms as Array<"FACEBOOK" | "INSTAGRAM" | "YOUTUBE"> },
      status: { not: "REVOKED" },
    },
    select: { id: true },
  });

  if (accounts.length === 0) {
    return res
      .status(404)
      .json({ status: "error", message: "Social account not found." });
  }

  const accountIds = accounts.map((account) => account.id);
  await prisma.$transaction([
    prisma.socialAccount.updateMany({
      where: { userId, id: { in: accountIds } },
      data: {
        status: "REVOKED",
        accessToken: null,
        refreshToken: null,
        tokenExpiresAt: null,
        metadata: {
          disconnectedAt: new Date().toISOString(),
          disconnectedBy: "user",
        },
      },
    }),
    prisma.metaAccountDetail.updateMany({
      where: { socialAccountId: { in: accountIds } },
      data: { pageAccessToken: null },
    }),
  ]);

  const connectedCount = await prisma.socialAccount.count({
    where: { userId, status: "CONNECTED" },
  });
  if (connectedCount === 0) {
    await prisma.influencerProfile.update({
      where: { userId },
      data: { isVerified: false },
    });
  }

  return res.status(200).json({
    status: "success",
    message: `${platform} account disconnected.`,
  });
};

export const enqueueMySocialBackfill = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const rawDays = Number(req.body?.days ?? req.query?.days ?? 90);
  const days =
    Number.isFinite(rawDays) && rawDays >= 1 && rawDays <= 90
      ? Math.floor(rawDays)
      : 90;

  const prisma = await getPrisma();
  const accounts = await prisma.socialAccount.findMany({
    where: { userId, status: "CONNECTED" },
    select: { id: true, platform: true },
  });

  if (accounts.length === 0) {
    return res.status(404).json({
      status: "error",
      message: "No connected social accounts found.",
    });
  }

  const results = [];
  for (const account of accounts) {
    if (
      account.platform === "YOUTUBE" ||
      account.platform === "INSTAGRAM" ||
      account.platform === "FACEBOOK"
    ) {
      const queued = await enqueueSocialBackfillDays(
        {
          userId,
          socialAccountId: account.id,
          platform: account.platform,
        },
        days,
      );
      results.push({ platform: account.platform, ...queued });
    }
  }

  return res.status(200).json({
    status: "success",
    message: `Enqueued ${days}-day backfill jobs to OCI Queue.`,
    data: { days, results },
  });
};
