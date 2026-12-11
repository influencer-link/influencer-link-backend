import { getPrisma } from "../utils/prisma.js";
import { logger } from "../utils/logger.js";

// ─── Meta helpers ─────────────────────────────────────────────────────────────

type MetaMediaItem = {
  like_count?: number | null;
  comments_count?: number | null;
};

function computeMetaEngagement(
  latestMedia: unknown,
  followersCount: number | null,
): {
  metaAvgLikes: number | null;
  metaAvgComments: number | null;
  metaEngagementRate: number | null;
} {
  const items = Array.isArray(latestMedia)
    ? (latestMedia as MetaMediaItem[]).filter(
        (m) =>
          typeof m === "object" &&
          m !== null &&
          (typeof m.like_count === "number" || typeof m.comments_count === "number"),
      )
    : [];

  if (items.length === 0 || !followersCount) {
    return { metaAvgLikes: null, metaAvgComments: null, metaEngagementRate: null };
  }

  const totalLikes = items.reduce((s, m) => s + (m.like_count ?? 0), 0);
  const totalComments = items.reduce((s, m) => s + (m.comments_count ?? 0), 0);
  const avgLikes = totalLikes / items.length;
  const avgComments = totalComments / items.length;
  const engagementRate = ((avgLikes + avgComments) / followersCount) * 100;

  return {
    metaAvgLikes: Math.round(avgLikes * 100) / 100,
    metaAvgComments: Math.round(avgComments * 100) / 100,
    metaEngagementRate: Math.round(engagementRate * 100) / 100,
  };
}

// ─── YouTube helpers ───────────────────────────────────────────────────────────

type YTPerformance = {
  avgViews?: number | null;
  avgLikes?: number | null;
  avgComments?: number | null;
  engagementRateByViews?: number | null;
  engagementRateBySubscribers?: number | null;
};

type YTChannelAnalytics = {
  views?: number | null;
  estimatedMinutesWatched?: number | null;
  averageViewDuration?: number | null;
  averageViewPercentage?: number | null;
  impressions?: number | null;
  impressionClickThroughRate?: number | null;
  subscribersGained?: number | null;
  subscribersLost?: number | null;
  likes?: number | null;
  comments?: number | null;
  shares?: number | null;
};

type YTDemographics = {
  topCountries?: unknown;
  ageGenderBreakdown?: unknown;
};

function safeNum(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  return null;
}

function safeInt(v: unknown): number | null {
  const n = safeNum(v);
  return n !== null ? Math.round(n) : null;
}

// ─── Main computation ──────────────────────────────────────────────────────────

export async function recomputeInfluencerMetrics(userId: string): Promise<void> {
  const prisma = await getPrisma();

  const accounts = await prisma.socialAccount.findMany({
    where: { userId, status: "CONNECTED" },
    include: { metaDetail: true, youtubeDetail: true },
  });

  const instagramAccount = accounts.find((a) => a.platform === "INSTAGRAM");
  const facebookAccount = accounts.find((a) => a.platform === "FACEBOOK");
  const metaAccount = instagramAccount || facebookAccount;
  const ytAccount = accounts.find((a) => a.platform === "YOUTUBE");

  // ── Meta ────────────────────────────────────────────────────────────────────
  const metaFollowers = metaAccount?.followersCount ?? null;
  const metaMediaCount = metaAccount?.mediaCount ?? null;
  const metaMediaRaw = metaAccount?.metaDetail?.latestMedia ?? null;
  const { metaAvgLikes, metaAvgComments, metaEngagementRate } =
    computeMetaEngagement(metaMediaRaw, metaFollowers);

  // ── YouTube — basics ────────────────────────────────────────────────────────
  const ytDetail = ytAccount?.youtubeDetail ?? null;
  const ytSubscribers = ytDetail?.subscriberCount ?? null;
  const ytVideoCount = ytDetail?.videoCount ?? null;
  const ytTotalViews = ytDetail?.totalViewCount ?? null;

  const ytMetadata = (ytDetail?.metadata ?? null) as {
    performance?: YTPerformance;
    channelAnalytics?: YTChannelAnalytics;
    demographics?: YTDemographics;
  } | null;

  const perf = ytMetadata?.performance ?? null;
  const ytAvgViews = safeInt(perf?.avgViews);
  const ytAvgLikes = safeInt(perf?.avgLikes);
  const ytAvgComments = safeInt(perf?.avgComments);
  const ytEngagementRateByViews = safeNum(perf?.engagementRateByViews);
  const ytEngagementRateBySubscribers = safeNum(perf?.engagementRateBySubscribers);

  // ── YouTube — Analytics 28-day ───────────────────────────────────────────────
  const ca = ytMetadata?.channelAnalytics ?? null;
  const ytImpressions = safeInt(ca?.impressions);
  const ytImpressionCtr = safeNum(ca?.impressionClickThroughRate);
  const ytEstMinutesWatched = safeInt(ca?.estimatedMinutesWatched);
  const ytAvgViewDuration = safeNum(ca?.averageViewDuration);
  const ytAvgViewPercentage = safeNum(ca?.averageViewPercentage);
  const ytShareCount = safeInt(ca?.shares);
  const ytSubscribersGained = safeInt(ca?.subscribersGained);
  const ytSubscribersLost = safeInt(ca?.subscribersLost);

  // ── Demographics ─────────────────────────────────────────────────────────────
  const demo = ytMetadata?.demographics ?? null;
  const ytTopCountries = demo?.topCountries ?? null;
  const ytAgeGenderBreakdown = demo?.ageGenderBreakdown ?? null;

  // ── Cross-platform aggregates ────────────────────────────────────────────────
  const metaF = metaFollowers ?? 0;
  const ytF = ytSubscribers ?? 0;
  const totalFollowers = metaF + ytF > 0 ? metaF + ytF : null;
  const totalMediaCount =
    (metaMediaCount ?? 0) + (ytVideoCount ?? 0) > 0
      ? (metaMediaCount ?? 0) + (ytVideoCount ?? 0)
      : null;

  const connectedPlatforms: string[] = [];
  if (instagramAccount) connectedPlatforms.push("INSTAGRAM");
  if (facebookAccount) connectedPlatforms.push("FACEBOOK");
  if (ytAccount) connectedPlatforms.push("YOUTUBE");

  // Weighted engagement rate: weight each platform's rate by its follower share
  let weightedEngagementRate: number | null = null;
  const metaRate = metaEngagementRate;
  const ytRate = ytEngagementRateBySubscribers;

  if (metaRate !== null && ytRate !== null && (metaF + ytF) > 0) {
    weightedEngagementRate =
      Math.round(
        ((metaRate * metaF + ytRate * ytF) / (metaF + ytF)) * 100,
      ) / 100;
  } else if (metaRate !== null) {
    weightedEngagementRate = metaRate;
  } else if (ytRate !== null) {
    weightedEngagementRate = ytRate;
  }

  // ── Upsert snapshot ──────────────────────────────────────────────────────────
  await prisma.influencerMetricSnapshot.upsert({
    where: { userId },
    create: {
      userId,
      connectedPlatforms,
      totalFollowers,
      totalMediaCount,
      weightedEngagementRate,
      metaFollowers,
      metaMediaCount,
      metaAvgLikes,
      metaAvgComments,
      metaEngagementRate,
      ytSubscribers,
      ytVideoCount,
      ytTotalViews,
      ytAvgViews,
      ytAvgLikes,
      ytAvgComments,
      ytEngagementRateByViews,
      ytEngagementRateBySubscribers,
      ytImpressions,
      ytImpressionCtr,
      ytEstMinutesWatched,
      ytAvgViewDuration,
      ytAvgViewPercentage,
      ytShareCount,
      ytSubscribersGained,
      ytSubscribersLost,
      ...(ytTopCountries !== null ? { ytTopCountries } : {}),
      ...(ytAgeGenderBreakdown !== null ? { ytAgeGenderBreakdown } : {}),
      lastComputedAt: new Date(),
      metaLastSyncAt: metaAccount?.lastSyncAt ?? null,
      ytLastSyncAt: ytAccount?.lastSyncAt ?? null,
    },
    update: {
      connectedPlatforms,
      totalFollowers,
      totalMediaCount,
      weightedEngagementRate,
      metaFollowers,
      metaMediaCount,
      metaAvgLikes,
      metaAvgComments,
      metaEngagementRate,
      ytSubscribers,
      ytVideoCount,
      ytTotalViews,
      ytAvgViews,
      ytAvgLikes,
      ytAvgComments,
      ytEngagementRateByViews,
      ytEngagementRateBySubscribers,
      ytImpressions,
      ytImpressionCtr,
      ytEstMinutesWatched,
      ytAvgViewDuration,
      ytAvgViewPercentage,
      ytShareCount,
      ytSubscribersGained,
      ytSubscribersLost,
      ...(ytTopCountries !== null ? { ytTopCountries } : {}),
      ...(ytAgeGenderBreakdown !== null ? { ytAgeGenderBreakdown } : {}),
      lastComputedAt: new Date(),
      metaLastSyncAt: metaAccount?.lastSyncAt ?? null,
      ytLastSyncAt: ytAccount?.lastSyncAt ?? null,
    },
  });

  // Keep InfluencerProfile.avgEngagementRate in sync (used by brand discover filter/sort)
  if (weightedEngagementRate !== null) {
    await prisma.influencerProfile.updateMany({
      where: { userId },
      data: { avgEngagementRate: weightedEngagementRate },
    });
  }

  logger.info({ userId, weightedEngagementRate, totalFollowers, connectedPlatforms }, "Influencer metrics recomputed.");
}
