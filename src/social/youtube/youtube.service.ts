import { Prisma } from "@prisma/client";
import { envConfig } from "../../utils/env.js";
import { markWizardSocialSectionSaved } from "../../influencer/onboarding.service.js";
import { recomputeInfluencerMetrics } from "../../influencer/metrics.service.js";
import { getPrisma } from "../../utils/prisma.js";
import { fetchJsonWithInit } from "../social.utils.js";
import type {
  GoogleTokenResponse,
  YouTubeAnalyticsReportResponse,
  YouTubeChannelsResponse,
  YouTubePlaylistItemsResponse,
  YouTubeSearchResponse,
  YouTubeVideoCategoriesResponse,
  YouTubeVideoStatsResponse,
} from "./youtube.schema.js";
import { logger } from "../../utils/logger.js";
import { enqueueSocialBackfillDays } from "../oci-queue.service.js";

type YouTubeChannelResource = NonNullable<
  YouTubeChannelsResponse["items"]
>[number];

type VideoSnippetFields = {
  videoId: string;
  title: string | null;
  description: string | null;
  publishedAt: string | null;
  thumbnailUrl: string | null;
};

type YouTubeVideoInsight = {
  id: string;
  title: string | null;
  description: string | null;
  publishedAt: string | null;
  thumbnailUrl: string | null;
  viewCount: string | null;
  likeCount: string | null;
  commentCount: string | null;
  durationSeconds: number | null;
  format: "SHORTS" | "LONG_VIDEO";
  categoryId: string | null;
  tags: string[];
  topicCategories: string[];
  definition: string | null;
  hasCaptions: boolean;
  defaultAudioLanguage: string | null;
  madeForKids: boolean | null;
  videoUrl: string;
};

type YouTubeContentBreakdown = {
  totalVideosAnalyzed: number;
  shortsCount: number;
  longFormCount: number;
  shortsPercentage: number;
  avgShortsViews: number | null;
  avgLongFormViews: number | null;
  topCategories: Array<{
    categoryId: string;
    categoryName: string;
    count: number;
  }>;
  topTags: Array<{
    tag: string;
    count: number;
  }>;
  languages: Array<{
    language: string;
    count: number;
  }>;
  lastUpdatedAt: string;
};

type YouTubeAudienceDemographics = {
  ageGenderBreakdown: Array<{
    ageGroup: string;
    gender: string;
    viewerPercentage: number;
  }>;
  topCountries: Array<{
    country: string;
    views: number;
    estimatedMinutesWatched: number;
  }>;
  topStatesInTopCountry: Array<{
    country: string;
    province: string;
    views: number;
    estimatedMinutesWatched: number;
  }>;
  deviceBreakdown: Array<{
    deviceType: string;
    views: number;
    estimatedMinutesWatched: number;
  }>;
  operatingSystemBreakdown: Array<{
    operatingSystem: string;
    views: number;
    estimatedMinutesWatched: number;
  }>;
  subscribedStatusBreakdown: Array<{
    subscribedStatus: string;
    views: number;
    estimatedMinutesWatched: number;
  }>;
  trafficSources: Array<{
    sourceType: string;
    views: number;
    estimatedMinutesWatched: number;
  }>;
  sharingServices: Array<{
    service: string;
    shares: number;
  }>;
  creatorContentTypeBreakdown: Array<{
    contentType: string;
    views: number;
    estimatedMinutesWatched: number;
    likes: number;
    comments: number;
    shares: number;
  }>;
  dailyTrend: Array<{
    day: string;
    views: number;
    likes: number;
    comments: number;
    subscribersGained: number;
  }>;
  dateRange: {
    startDate: string;
    endDate: string;
  };
  lastUpdatedAt: string;
};

type YouTubeChannelAnalytics = {
  views: number;
  estimatedMinutesWatched: number;
  averageViewDuration: number;
  averageViewPercentage: number;
  impressions: number;
  impressionClickThroughRate: number;
  subscribersGained: number;
  subscribersLost: number;
  likes: number;
  comments: number;
  shares: number;
  dateRange: { startDate: string; endDate: string };
  lastUpdatedAt: string;
};

type YouTubeTopContentItem = {
  id: string;
  title: string | null;
  description: string | null;
  thumbnailUrl: string | null;
  publishedAt: string | null;
  url: string;
  metrics: {
    viewsLast30Days: number;
    likesLast30Days: number | null;
    commentsLast30Days: number | null;
  };
};

type YouTubeTopContentSnapshot = {
  items: YouTubeTopContentItem[];
  dateRange: { startDate: string; endDate: string };
  refreshedAt: string;
};

function formatDateOnly(date: Date) {
  return date.toISOString().slice(0, 10);
}

function metadataObject(value: Prisma.JsonValue | null | undefined): Prisma.JsonObject {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Prisma.JsonObject
    : {};
}

function safeInt(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function round2(value: number) {
  return Math.round(value * 100) / 100;
}

function buildYouTubePerformanceMetrics(
  latestVideos: YouTubeVideoInsight[],
  subscriberCount: number,
) {
  const totalVideosAnalyzed = latestVideos.length;
  const aggregate = latestVideos.reduce(
    (acc, video) => {
      acc.views += safeInt(video.viewCount);
      acc.likes += safeInt(video.likeCount);
      acc.comments += safeInt(video.commentCount);
      return acc;
    },
    { views: 0, likes: 0, comments: 0 },
  );

  const avgViews = totalVideosAnalyzed > 0 ? aggregate.views / totalVideosAnalyzed : 0;
  const avgLikes = totalVideosAnalyzed > 0 ? aggregate.likes / totalVideosAnalyzed : 0;
  const avgComments =
    totalVideosAnalyzed > 0 ? aggregate.comments / totalVideosAnalyzed : 0;
  const avgEngagementCount = avgLikes + avgComments;
  const engagementRateByViews =
    avgViews > 0 ? (avgEngagementCount / avgViews) * 100 : 0;
  const engagementRateBySubscribers =
    subscriberCount > 0 ? (avgEngagementCount / subscriberCount) * 100 : 0;

  const topVideoByViews = [...latestVideos].sort(
    (a, b) => safeInt(b.viewCount) - safeInt(a.viewCount),
  )[0];

  const latestPublishedAt = latestVideos
    .map((video) => video.publishedAt)
    .filter((v): v is string => Boolean(v))
    .sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0];

  return {
    totalVideosAnalyzed,
    totalViewsAnalyzed: aggregate.views,
    totalLikesAnalyzed: aggregate.likes,
    totalCommentsAnalyzed: aggregate.comments,
    avgViews: Math.round(avgViews),
    avgLikes: Math.round(avgLikes),
    avgComments: Math.round(avgComments),
    avgEngagementCount: round2(avgEngagementCount),
    engagementRateByViews: round2(engagementRateByViews),
    engagementRateBySubscribers: subscriberCount > 0 ? round2(engagementRateBySubscribers) : null,
    latestPublishedAt: latestPublishedAt ?? null,
    topVideoByViews: topVideoByViews
      ? {
          id: topVideoByViews.id,
          title: topVideoByViews.title,
          viewCount: topVideoByViews.viewCount,
          likeCount: topVideoByViews.likeCount,
          commentCount: topVideoByViews.commentCount,
          videoUrl: topVideoByViews.videoUrl,
        }
      : null,
  };
}

function parseIsoDurationSeconds(isoDuration?: string | null): number | null {
  if (!isoDuration) return null;
  const match = isoDuration.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!match) return null;
  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2] ?? 0);
  const seconds = Number(match[3] ?? 0);
  return hours * 3600 + minutes * 60 + seconds;
}

const YOUTUBE_CATEGORY_FALLBACKS: Record<string, string> = {
  "1": "Film & Animation",
  "2": "Autos & Vehicles",
  "10": "Music",
  "15": "Pets & Animals",
  "17": "Sports",
  "19": "Travel & Events",
  "20": "Gaming",
  "22": "People & Blogs",
  "23": "Comedy",
  "24": "Entertainment",
  "25": "News & Politics",
  "26": "Howto & Style",
  "27": "Education",
  "28": "Science & Technology",
  "29": "Nonprofits & Activism",
};

async function resolveYouTubeCategoryNames(
  accessToken: string,
  categoryIds: string[],
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const uniqueIds = [...new Set(categoryIds.filter(Boolean))];
  if (uniqueIds.length === 0) return map;

  for (const id of uniqueIds) {
    if (YOUTUBE_CATEGORY_FALLBACKS[id]) {
      map.set(id, YOUTUBE_CATEGORY_FALLBACKS[id]);
    }
  }

  const missingIds = uniqueIds.filter((id) => !map.has(id));
  if (missingIds.length === 0) return map;

  try {
    const url = new URL("https://www.googleapis.com/youtube/v3/videoCategories");
    url.searchParams.set("part", "snippet");
    url.searchParams.set("id", missingIds.join(","));
    const response = await fetchJsonWithInit<YouTubeVideoCategoriesResponse>(
      url.toString(),
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    for (const item of response.items ?? []) {
      const title = item.snippet?.title?.trim();
      if (item.id && title) {
        map.set(item.id, title);
      }
    }
  } catch (error) {
    logger.warn({ error }, "YouTube videoCategories fetch failed; using fallback names.");
  }

  return map;
}

async function buildYouTubeContentBreakdown(
  videos: YouTubeVideoInsight[],
  accessToken: string,
): Promise<YouTubeContentBreakdown | null> {
  if (videos.length === 0) return null;

  const shorts = videos.filter((v) => v.format === "SHORTS");
  const longForm = videos.filter((v) => v.format === "LONG_VIDEO");
  const avgViewsFor = (list: YouTubeVideoInsight[]) => {
    if (list.length === 0) return null;
    const total = list.reduce((sum, v) => sum + safeInt(v.viewCount), 0);
    return Math.round(total / list.length);
  };

  const categoryCounts = new Map<string, number>();
  for (const video of videos) {
    if (video.categoryId) {
      categoryCounts.set(video.categoryId, (categoryCounts.get(video.categoryId) ?? 0) + 1);
    }
  }
  const categoryNames = await resolveYouTubeCategoryNames(accessToken, [...categoryCounts.keys()]);
  const topCategories = [...categoryCounts.entries()]
    .map(([categoryId, count]) => ({
      categoryId,
      categoryName: categoryNames.get(categoryId) ?? `Category ${categoryId}`,
      count,
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  const tagCounts = new Map<string, number>();
  const languageCounts = new Map<string, number>();
  for (const video of videos) {
    for (const tag of video.tags) {
      const normalized = tag.trim().toLowerCase();
      if (normalized) tagCounts.set(normalized, (tagCounts.get(normalized) ?? 0) + 1);
    }
    if (video.defaultAudioLanguage) {
      const lang = video.defaultAudioLanguage.trim();
      if (lang) languageCounts.set(lang, (languageCounts.get(lang) ?? 0) + 1);
    }
  }
  const topTags = [...tagCounts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 15);
  const languages = [...languageCounts.entries()]
    .map(([language, count]) => ({ language, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  return {
    totalVideosAnalyzed: videos.length,
    shortsCount: shorts.length,
    longFormCount: longForm.length,
    shortsPercentage: round2((shorts.length / videos.length) * 100),
    avgShortsViews: avgViewsFor(shorts),
    avgLongFormViews: avgViewsFor(longForm),
    topCategories,
    topTags,
    languages,
    lastUpdatedAt: new Date().toISOString(),
  };
}

async function attachStatisticsToVideos(
  accessToken: string,
  snippets: VideoSnippetFields[],
): Promise<YouTubeVideoInsight[]> {
  const videoIds = snippets.map((v) => v.videoId).filter(Boolean);
  if (videoIds.length === 0) {
    return [];
  }

  const statsUrl = new URL("https://www.googleapis.com/youtube/v3/videos");
  statsUrl.searchParams.set(
    "part",
    "snippet,statistics,contentDetails,topicDetails,status",
  );
  statsUrl.searchParams.set("id", videoIds.join(","));

  const statsData = await fetchJsonWithInit<YouTubeVideoStatsResponse>(
    statsUrl.toString(),
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );

  const videoMap = new Map(
    (statsData.items ?? []).map((item) => [item.id, item]),
  );

  return snippets.map((item) => {
    const details = videoMap.get(item.videoId);
    const stats = details?.statistics;
    const durationSeconds = parseIsoDurationSeconds(details?.contentDetails?.duration);
    const textForShortsCheck = `${item.title ?? ""} ${item.description ?? ""}`.toLowerCase();
    const isShort =
      (durationSeconds !== null && durationSeconds > 0 && durationSeconds <= 60) ||
      textForShortsCheck.includes("#shorts");

    return {
      id: item.videoId,
      title: item.title,
      description: item.description,
      publishedAt: item.publishedAt,
      thumbnailUrl: item.thumbnailUrl,
      viewCount: stats?.viewCount ?? null,
      likeCount: stats?.likeCount ?? null,
      commentCount: stats?.commentCount ?? null,
      durationSeconds,
      format: isShort ? "SHORTS" : "LONG_VIDEO",
      categoryId: details?.snippet?.categoryId ?? null,
      tags: (details?.snippet?.tags ?? []).slice(0, 15),
      topicCategories: details?.topicDetails?.topicCategories ?? [],
      definition: details?.contentDetails?.definition ?? null,
      hasCaptions: details?.contentDetails?.caption === "true",
      defaultAudioLanguage:
        details?.snippet?.defaultAudioLanguage ??
        details?.snippet?.defaultLanguage ??
        null,
      madeForKids: details?.status?.madeForKids ?? null,
      videoUrl: `https://www.youtube.com/watch?v=${item.videoId}`,
    };
  });
}

export async function fetchLatestYouTubeVideosViaUploadsPlaylist(
  accessToken: string,
  uploadsPlaylistId: string,
  maxResults = 12,
) {
  const playlistUrl = new URL(
    "https://www.googleapis.com/youtube/v3/playlistItems",
  );
  playlistUrl.searchParams.set("part", "snippet,contentDetails");
  playlistUrl.searchParams.set("playlistId", uploadsPlaylistId);
  playlistUrl.searchParams.set("maxResults", String(maxResults));

  const playlistData = await fetchJsonWithInit<YouTubePlaylistItemsResponse>(
    playlistUrl.toString(),
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );

  const snippets: VideoSnippetFields[] = (playlistData.items ?? [])
    .map((row) => {
      const videoId = row.contentDetails?.videoId;
      if (!videoId) return null;
      return {
        videoId,
        title: row.snippet?.title ?? null,
        description: row.snippet?.description ?? null,
        publishedAt: row.snippet?.publishedAt ?? null,
        thumbnailUrl:
          row.snippet?.thumbnails?.high?.url ??
          row.snippet?.thumbnails?.medium?.url ??
          row.snippet?.thumbnails?.default?.url ??
          null,
      };
    })
    .filter((v): v is VideoSnippetFields => v !== null);

  return attachStatisticsToVideos(accessToken, snippets);
}

export function getGoogleScopes() {
  return envConfig.GOOGLE_SCOPES.split(",")
    .map((scope) => scope.trim())
    .filter(Boolean);
}

async function fetchYouTubeAudienceDemographics(
  accessToken: string,
  channelPublishedAt?: string | null,
): Promise<YouTubeAudienceDemographics | null> {
  const endDate = new Date();
  const endDateText = formatDateOnly(endDate);
  const startDate28 = new Date(endDate);
  startDate28.setDate(startDate28.getDate() - 27);
  const startDate28Text = formatDateOnly(startDate28);

  const lifetimeStart = channelPublishedAt
    ? channelPublishedAt.slice(0, 10)
    : "2015-01-01";

  const fetchForWindow = async (startDateText: string): Promise<YouTubeAudienceDemographics | null> => {
    const buildReportUrl = (
      dimensions: string,
      metrics: string,
      sort: string,
      maxResults: string,
      filters?: string,
    ) => {
      const reportUrl = new URL("https://youtubeanalytics.googleapis.com/v2/reports");
      reportUrl.searchParams.set("ids", "channel==MINE");
      reportUrl.searchParams.set("startDate", startDateText);
      reportUrl.searchParams.set("endDate", endDateText);
      reportUrl.searchParams.set("metrics", metrics);
      reportUrl.searchParams.set("dimensions", dimensions);
      reportUrl.searchParams.set("sort", sort);
      reportUrl.searchParams.set("maxResults", maxResults);
      if (filters) {
        reportUrl.searchParams.set("filters", filters);
      }
      return reportUrl.toString();
    };

    const fetchReportSafely = async (url: string) => {
      try {
        return await fetchJsonWithInit<YouTubeAnalyticsReportResponse>(url, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
      } catch {
        return null;
      }
    };

    const parseDimensionViews = (data: YouTubeAnalyticsReportResponse | null) =>
      (data?.rows ?? [])
        .map((row) => {
          const key = String(row[0] ?? "").trim();
          const views = Number(row[1] ?? 0);
          const estimatedMinutesWatched = Number(row[2] ?? 0);
          if (!key || !Number.isFinite(views)) return null;
          return {
            key,
            views: Math.max(0, Math.round(views)),
            estimatedMinutesWatched: Number.isFinite(estimatedMinutesWatched)
              ? Math.max(0, Math.round(estimatedMinutesWatched))
              : 0,
          };
        })
        .filter(
          (row): row is { key: string; views: number; estimatedMinutesWatched: number } =>
            row !== null,
        );

    const [
      ageGenderData,
      countryData,
      deviceData,
      osData,
      subscribedData,
      trafficData,
      sharingData,
      creatorContentData,
      dailyData,
    ] = await Promise.all([
      fetchReportSafely(
        buildReportUrl("ageGroup,gender", "viewerPercentage", "-viewerPercentage", "25"),
      ),
      fetchReportSafely(
        buildReportUrl("country", "views,estimatedMinutesWatched", "-views", "15"),
      ),
      fetchReportSafely(
        buildReportUrl("deviceType", "views,estimatedMinutesWatched", "-views", "10"),
      ),
      fetchReportSafely(
        buildReportUrl("operatingSystem", "views,estimatedMinutesWatched", "-views", "10"),
      ),
      fetchReportSafely(
        buildReportUrl("subscribedStatus", "views,estimatedMinutesWatched", "-views", "5"),
      ),
      fetchReportSafely(
        buildReportUrl("insightTrafficSourceType", "views,estimatedMinutesWatched", "-views", "10"),
      ),
      fetchReportSafely(
        buildReportUrl("sharingService", "shares", "-shares", "10"),
      ),
      fetchReportSafely(
        buildReportUrl(
          "creatorContentType",
          "views,estimatedMinutesWatched,likes,comments,shares",
          "-views",
          "10",
        ),
      ),
      fetchReportSafely(
        buildReportUrl("day", "views,likes,comments,subscribersGained", "day", "30"),
      ),
    ]);

    const ageGenderBreakdown = (ageGenderData?.rows ?? [])
      .map((row) => {
        const ageGroup = String(row[0] ?? "").trim();
        const gender = String(row[1] ?? "").trim();
        const viewerPercentage = Number(row[2] ?? 0);
        if (!ageGroup || !gender || !Number.isFinite(viewerPercentage)) {
          return null;
        }
        return { ageGroup, gender, viewerPercentage: round2(viewerPercentage) };
      })
      .filter(
        (
          row,
        ): row is {
          ageGroup: string;
          gender: string;
          viewerPercentage: number;
        } => row !== null,
      );

    const topCountries = parseDimensionViews(countryData).map((r) => ({
      country: r.key,
      views: r.views,
      estimatedMinutesWatched: r.estimatedMinutesWatched,
    }));

    const topCountryCode = topCountries[0]?.country;
    const provinceData = topCountryCode
      ? await fetchReportSafely(
          buildReportUrl(
            "province",
            "views,estimatedMinutesWatched",
            "-views",
            "15",
            `country==${topCountryCode}`,
          ),
        )
      : null;

    const topStatesInTopCountry = parseDimensionViews(provinceData).map((r) => ({
      country: topCountryCode ?? "",
      province: r.key,
      views: r.views,
      estimatedMinutesWatched: r.estimatedMinutesWatched,
    }));

    const deviceBreakdown = parseDimensionViews(deviceData).map((r) => ({
      deviceType: r.key,
      views: r.views,
      estimatedMinutesWatched: r.estimatedMinutesWatched,
    }));

    const operatingSystemBreakdown = parseDimensionViews(osData).map((r) => ({
      operatingSystem: r.key,
      views: r.views,
      estimatedMinutesWatched: r.estimatedMinutesWatched,
    }));

    const subscribedStatusBreakdown = parseDimensionViews(subscribedData).map((r) => ({
      subscribedStatus: r.key,
      views: r.views,
      estimatedMinutesWatched: r.estimatedMinutesWatched,
    }));

    const trafficSources = parseDimensionViews(trafficData).map((r) => ({
      sourceType: r.key,
      views: r.views,
      estimatedMinutesWatched: r.estimatedMinutesWatched,
    }));

    const sharingServices = (sharingData?.rows ?? [])
      .map((row) => {
        const service = String(row[0] ?? "").trim();
        const shares = safeInt(row[1]);
        if (!service) return null;
        return { service, shares };
      })
      .filter((r): r is { service: string; shares: number } => r !== null);

    const creatorContentTypeBreakdown = (creatorContentData?.rows ?? [])
      .map((row) => {
        const contentType = String(row[0] ?? "").trim();
        if (!contentType) return null;
        return {
          contentType,
          views: safeInt(row[1]),
          estimatedMinutesWatched: safeInt(row[2]),
          likes: safeInt(row[3]),
          comments: safeInt(row[4]),
          shares: safeInt(row[5]),
        };
      })
      .filter(
        (
          r,
        ): r is {
          contentType: string;
          views: number;
          estimatedMinutesWatched: number;
          likes: number;
          comments: number;
          shares: number;
        } => r !== null,
      );

    const dailyTrend = (dailyData?.rows ?? [])
      .map((row) => {
        const day = String(row[0] ?? "").trim();
        if (!day) return null;
        return {
          day,
          views: safeInt(row[1]),
          likes: safeInt(row[2]),
          comments: safeInt(row[3]),
          subscribersGained: safeInt(row[4]),
        };
      })
      .filter(
        (
          r,
        ): r is {
          day: string;
          views: number;
          likes: number;
          comments: number;
          subscribersGained: number;
        } => r !== null,
      );

    return {
      ageGenderBreakdown,
      topCountries,
      topStatesInTopCountry,
      deviceBreakdown,
      operatingSystemBreakdown,
      subscribedStatusBreakdown,
      trafficSources,
      sharingServices,
      creatorContentTypeBreakdown,
      dailyTrend,
      dateRange: {
        startDate: startDateText,
        endDate: endDateText,
      },
      lastUpdatedAt: new Date().toISOString(),
    };
  };

  try {
    const recent = await fetchForWindow(startDate28Text);
    if (
      recent &&
      recent.ageGenderBreakdown.length === 0 &&
      recent.topCountries.length === 0 &&
      lifetimeStart < startDate28Text
    ) {
      const lifetime = await fetchForWindow(lifetimeStart);
      if (lifetime) return lifetime;
    }
    return recent;
  } catch (error) {
    logger.warn(
      { error },
      "YouTube demographics fetch failed. Continuing without demographics.",
    );
    return null;
  }
}

async function fetchYouTubeChannelAnalytics(
  accessToken: string,
  days = 28,
): Promise<YouTubeChannelAnalytics | null> {
  const endDate = new Date();
  const startDate = new Date(endDate);
  startDate.setDate(startDate.getDate() - (days - 1));
  const startDateText = formatDateOnly(startDate);
  const endDateText = formatDateOnly(endDate);

  const coreUrl = new URL("https://youtubeanalytics.googleapis.com/v2/reports");
  coreUrl.searchParams.set("ids", "channel==MINE");
  coreUrl.searchParams.set("startDate", startDateText);
  coreUrl.searchParams.set("endDate", endDateText);
  coreUrl.searchParams.set(
    "metrics",
    "views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,subscribersGained,subscribersLost,likes,comments,shares",
  );

  const impressionsUrl = new URL("https://youtubeanalytics.googleapis.com/v2/reports");
  impressionsUrl.searchParams.set("ids", "channel==MINE");
  impressionsUrl.searchParams.set("startDate", startDateText);
  impressionsUrl.searchParams.set("endDate", endDateText);
  impressionsUrl.searchParams.set(
    "metrics",
    "impressions,impressionClickThroughRate",
  );

  try {
    const [coreData, impressionsData] = await Promise.all([
      fetchJsonWithInit<YouTubeAnalyticsReportResponse>(coreUrl.toString(), {
        headers: { Authorization: `Bearer ${accessToken}` },
      }),
      fetchJsonWithInit<YouTubeAnalyticsReportResponse>(
        impressionsUrl.toString(),
        { headers: { Authorization: `Bearer ${accessToken}` } },
      ).catch(() => null),
    ]);

    const row = coreData.rows?.[0] ?? [];
    const impRow = impressionsData?.rows?.[0] ?? [];
    return {
      views: safeInt(row[0]),
      estimatedMinutesWatched: safeInt(row[1]),
      averageViewDuration: round2(Number(row[2] ?? 0)),
      averageViewPercentage: round2(Number(row[3] ?? 0)),
      impressions: safeInt(impRow[0]),
      impressionClickThroughRate: round2(Number(impRow[1] ?? 0)),
      subscribersGained: safeInt(row[4]),
      subscribersLost: safeInt(row[5]),
      likes: safeInt(row[6]),
      comments: safeInt(row[7]),
      shares: safeInt(row[8]),
      dateRange: { startDate: startDateText, endDate: endDateText },
      lastUpdatedAt: new Date().toISOString(),
    };
  } catch (error) {
    logger.warn({ error }, "YouTube channel analytics fetch failed. Continuing without channel analytics.");
    return null;
  }
}

async function fetchTopYouTubeVideosLast30Days(
  accessToken: string,
): Promise<YouTubeTopContentSnapshot | null> {
  const endDate = new Date();
  endDate.setDate(endDate.getDate() - 1);
  const startDate = new Date(endDate);
  startDate.setDate(startDate.getDate() - 29);
  const dateRange = {
    startDate: formatDateOnly(startDate),
    endDate: formatDateOnly(endDate),
  };

  const analyticsUrl = new URL(
    "https://youtubeanalytics.googleapis.com/v2/reports",
  );
  analyticsUrl.searchParams.set("ids", "channel==MINE");
  analyticsUrl.searchParams.set("startDate", dateRange.startDate);
  analyticsUrl.searchParams.set("endDate", dateRange.endDate);
  analyticsUrl.searchParams.set("metrics", "views,likes,comments");
  analyticsUrl.searchParams.set("dimensions", "video");
  analyticsUrl.searchParams.set("sort", "-views");
  analyticsUrl.searchParams.set("maxResults", "50");

  try {
    const report = await fetchJsonWithInit<YouTubeAnalyticsReportResponse>(
      analyticsUrl.toString(),
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    const rows = (report.rows ?? [])
      .filter((row) => typeof row[0] === "string" && row[0].length > 0)
      .map((row) => ({
        id: row[0] as string,
        views: safeInt(row[1]),
        likes: row[2] == null ? null : safeInt(row[2]),
        comments: row[3] == null ? null : safeInt(row[3]),
      }));

    if (rows.length === 0) {
      return { items: [], dateRange, refreshedAt: new Date().toISOString() };
    }

    const videosUrl = new URL("https://www.googleapis.com/youtube/v3/videos");
    videosUrl.searchParams.set("part", "snippet");
    videosUrl.searchParams.set("id", rows.map((row) => row.id).join(","));
    const videoResponse = await fetchJsonWithInit<YouTubeVideoStatsResponse>(
      videosUrl.toString(),
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    const snippets = new Map(
      (videoResponse.items ?? []).map((video) => [video.id, video.snippet]),
    );
    const items = rows
      .filter((row) => snippets.has(row.id))
      .map((row) => {
        const snippet = snippets.get(row.id);
        return {
          id: row.id,
          title: snippet?.title ?? null,
          description: snippet?.description ?? null,
          thumbnailUrl:
            snippet?.thumbnails?.high?.url ??
            snippet?.thumbnails?.medium?.url ??
            snippet?.thumbnails?.default?.url ??
            null,
          publishedAt: snippet?.publishedAt ?? null,
          url: `https://www.youtube.com/watch?v=${row.id}`,
          metrics: {
            viewsLast30Days: row.views,
            likesLast30Days: row.likes,
            commentsLast30Days: row.comments,
          },
        };
      })
      .sort((a, b) => b.metrics.viewsLast30Days - a.metrics.viewsLast30Days)
      .slice(0, 50);

    return { items, dateRange, refreshedAt: new Date().toISOString() };
  } catch (error) {
    logger.warn(
      { error },
      "YouTube top videos analytics fetch failed; retaining the previous cache.",
    );
    return null;
  }
}

export async function exchangeYouTubeCodeForToken(
  code: string,
  redirectUri: string,
) {
  const payload = new URLSearchParams({
    client_id: envConfig.GOOGLE_CLIENT_ID,
    client_secret: envConfig.GOOGLE_CLIENT_SECRET,
    redirect_uri: redirectUri,
    grant_type: "authorization_code",
    code,
  });

  return fetchJsonWithInit<GoogleTokenResponse>(
    "https://oauth2.googleapis.com/token",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: payload.toString(),
    },
  );
}

export async function refreshGoogleAccessToken(refreshToken: string) {
  const payload = new URLSearchParams({
    client_id: envConfig.GOOGLE_CLIENT_ID,
    client_secret: envConfig.GOOGLE_CLIENT_SECRET,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });

  return fetchJsonWithInit<GoogleTokenResponse>(
    "https://oauth2.googleapis.com/token",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: payload.toString(),
    },
  );
}

export async function fetchYouTubeChannel(accessToken: string) {
  const url = new URL("https://www.googleapis.com/youtube/v3/channels");
  url.searchParams.set(
    "part",
    "id,snippet,statistics,brandingSettings,topicDetails,contentDetails",
  );
  url.searchParams.set("mine", "true");

  const response = await fetchJsonWithInit<YouTubeChannelsResponse>(
    url.toString(),
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );

  const channel = response.items?.[0] ?? null;
  if (!channel) {
    throw new Error("No YouTube channel found for this Google account.");
  }

  return channel;
}

/** Fallback when uploads playlist is missing or playlistItems fails. */
export async function fetchLatestYouTubeVideosViaSearch(
  accessToken: string,
  channelId: string,
  maxResults = 12,
) {
  const searchUrl = new URL("https://www.googleapis.com/youtube/v3/search");
  searchUrl.searchParams.set("part", "snippet");
  searchUrl.searchParams.set("channelId", channelId);
  searchUrl.searchParams.set("maxResults", String(maxResults));
  searchUrl.searchParams.set("order", "date");
  searchUrl.searchParams.set("type", "video");

  const searchData = await fetchJsonWithInit<YouTubeSearchResponse>(
    searchUrl.toString(),
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );

  const snippets: VideoSnippetFields[] = (searchData.items ?? [])
    .map((item) => {
      const videoId = item.id?.videoId;
      if (!videoId) return null;
      return {
        videoId,
        title: item.snippet?.title ?? null,
        description: item.snippet?.description ?? null,
        publishedAt: item.snippet?.publishedAt ?? null,
        thumbnailUrl:
          item.snippet?.thumbnails?.high?.url ??
          item.snippet?.thumbnails?.medium?.url ??
          item.snippet?.thumbnails?.default?.url ??
          null,
      };
    })
    .filter((v): v is VideoSnippetFields => v !== null);

  return attachStatisticsToVideos(accessToken, snippets);
}

/**
 * Latest channel videos: prefers uploads playlist (cheaper, reliable) then search.list.
 */
export async function fetchLatestYouTubeVideos(
  accessToken: string,
  channel: YouTubeChannelResource,
  maxResults = 25,
) {
  const uploadsId = channel.contentDetails?.relatedPlaylists?.uploads;
  if (uploadsId) {
    try {
      return await fetchLatestYouTubeVideosViaUploadsPlaylist(
        accessToken,
        uploadsId,
        maxResults,
      );
    } catch (error) {
      logger.warn(
        { error, channelId: channel.id },
        "YouTube playlistItems failed; falling back to search.list.",
      );
    }
  }

  return fetchLatestYouTubeVideosViaSearch(
    accessToken,
    channel.id,
    maxResults,
  );
}

// ---------------------------------------------------------------------------
// Sync (first connect — exchange code for tokens and fetch everything)
// ---------------------------------------------------------------------------

export async function syncYouTubeConnection(
  userId: string,
  code: string,
  redirectUri = envConfig.GOOGLE_REDIRECT_URI,
) {
  const prisma = await getPrisma();
  const token = await exchangeYouTubeCodeForToken(code, redirectUri);
  const channel = await fetchYouTubeChannel(token.access_token);

  const subscriberCount = Number(channel.statistics?.subscriberCount ?? "0");
  const videoCount = Number(channel.statistics?.videoCount ?? "0");
  const totalViewCount = channel.statistics?.viewCount ?? null;
  const tokenExpiresAt =
    typeof token.expires_in === "number"
      ? new Date(Date.now() + token.expires_in * 1000)
      : null;

  let latestVideos: Awaited<ReturnType<typeof fetchLatestYouTubeVideos>> = [];
  try {
    latestVideos = await fetchLatestYouTubeVideos(token.access_token, channel);
  } catch (error) {
    logger.warn(
      { error, userId },
      "YouTube latest videos fetch failed during connect; channel data still saved.",
    );
  }
  const performance = buildYouTubePerformanceMetrics(
    latestVideos as YouTubeVideoInsight[],
    Number.isFinite(subscriberCount) ? subscriberCount : 0,
  );
  const [demographics, channelAnalytics, topVideosLast30Days, contentBreakdown] =
    await Promise.all([
      fetchYouTubeAudienceDemographics(token.access_token, channel.snippet?.publishedAt),
      fetchYouTubeChannelAnalytics(token.access_token),
      fetchTopYouTubeVideosLast30Days(token.access_token),
      buildYouTubeContentBreakdown(
        latestVideos as YouTubeVideoInsight[],
        token.access_token,
      ),
    ]);

  // Upsert the social account — one row per (userId, YOUTUBE), never duplicated
  const socialAccount = await prisma.socialAccount.upsert({
    where: {
      userId_platform: {
        userId,
        platform: "YOUTUBE",
      },
    },
    create: {
      userId,
      platform: "YOUTUBE",
      status: "CONNECTED",
      providerAccountId: channel.id,
      accessToken: token.access_token,
      refreshToken: token.refresh_token ?? null,
      tokenExpiresAt,
      scopes: getGoogleScopes(),
      followersCount: Number.isFinite(subscriberCount) ? subscriberCount : null,
      mediaCount: Number.isFinite(videoCount) ? videoCount : null,
      connectedAt: new Date(),
      lastSyncAt: new Date(),
    },
    update: {
      status: "CONNECTED",
      providerAccountId: channel.id,
      accessToken: token.access_token,
      refreshToken: token.refresh_token ?? null,
      tokenExpiresAt,
      scopes: getGoogleScopes(),
      followersCount: Number.isFinite(subscriberCount) ? subscriberCount : null,
      mediaCount: Number.isFinite(videoCount) ? videoCount : null,
      connectedAt: new Date(),
      lastSyncAt: new Date(),
    },
  });

  const existingDetail = await prisma.youTubeAccountDetail.findUnique({
    where: { socialAccountId: socialAccount.id },
    select: { metadata: true },
  });
  const channelInfo = {
    keywords: channel.brandingSettings?.channel?.keywords ?? null,
    defaultLanguage: channel.snippet?.defaultLanguage ?? null,
    hiddenSubscriberCount: channel.statistics?.hiddenSubscriberCount ?? false,
    topicIds: channel.topicDetails?.topicIds ?? [],
  };
  const metadata = {
    ...metadataObject(existingDetail?.metadata),
    channelInfo,
    performance,
    demographics,
    channelAnalytics,
    ...(contentBreakdown ? { contentBreakdown } : {}),
    ...(topVideosLast30Days ? { topVideosLast30Days } : {}),
  };

  // Upsert the YouTube-specific detail row
  await prisma.youTubeAccountDetail.upsert({
    where: {
      socialAccountId: socialAccount.id,
    },
    create: {
      socialAccountId: socialAccount.id,
      channelId: channel.id,
      channelTitle: channel.snippet?.title ?? null,
      channelCustomUrl: channel.snippet?.customUrl ?? null,
      channelDescription:
        channel.brandingSettings?.channel?.description ??
        channel.snippet?.description ??
        null,
      channelBannerUrl:
        channel.brandingSettings?.image?.bannerExternalUrl ?? null,
      channelCountry:
        channel.brandingSettings?.channel?.country ??
        channel.snippet?.country ??
        null,
      channelPublishedAt: channel.snippet?.publishedAt ?? null,
      subscriberCount: Number.isFinite(subscriberCount)
        ? subscriberCount
        : null,
      videoCount: Number.isFinite(videoCount) ? videoCount : null,
      totalViewCount,
      topicCategories: channel.topicDetails?.topicCategories ?? [],
      latestVideos: latestVideos.length > 0 ? latestVideos : Prisma.DbNull,
      metadata,
    },
    update: {
      channelId: channel.id,
      channelTitle: channel.snippet?.title ?? null,
      channelCustomUrl: channel.snippet?.customUrl ?? null,
      channelDescription:
        channel.brandingSettings?.channel?.description ??
        channel.snippet?.description ??
        null,
      channelBannerUrl:
        channel.brandingSettings?.image?.bannerExternalUrl ?? null,
      channelCountry:
        channel.brandingSettings?.channel?.country ??
        channel.snippet?.country ??
        null,
      channelPublishedAt: channel.snippet?.publishedAt ?? null,
      subscriberCount: Number.isFinite(subscriberCount)
        ? subscriberCount
        : null,
      videoCount: Number.isFinite(videoCount) ? videoCount : null,
      totalViewCount,
      topicCategories: channel.topicDetails?.topicCategories ?? [],
      latestVideos: latestVideos.length > 0 ? latestVideos : Prisma.DbNull,
      metadata,
    },
  });

  await recomputeInfluencerMetrics(userId);
  await markWizardSocialSectionSaved(userId);

  void enqueueSocialBackfillDays(
    { userId, socialAccountId: socialAccount.id, platform: "YOUTUBE" },
    90,
  ).catch((err) => {
    logger.warn({ err, userId }, "Failed to enqueue YouTube 90-day OCI backfill.");
  });

  return {
    account: socialAccount,
    summary: {
      channelId: channel.id,
      channelTitle: channel.snippet?.title ?? null,
      channelDescription:
        channel.brandingSettings?.channel?.description ?? null,
      channelCountry:
        channel.brandingSettings?.channel?.country ?? null,
      channelBannerUrl:
        channel.brandingSettings?.image?.bannerExternalUrl ?? null,
      subscriberCount: Number.isFinite(subscriberCount)
        ? subscriberCount
        : null,
      videoCount: Number.isFinite(videoCount) ? videoCount : null,
      totalViewCount,
      topicCategories: channel.topicDetails?.topicCategories ?? [],
      latestVideosCount: latestVideos.length,
      performance,
      demographics,
      topVideosLast30DaysCount: topVideosLast30Days?.items.length ?? 0,
    },
  };
}

// ---------------------------------------------------------------------------
// Refresh (re-fetch data using existing tokens)
// ---------------------------------------------------------------------------

export async function refreshYouTubeConnection(socialAccountId: string) {
  const prisma = await getPrisma();
  const account = await prisma.socialAccount.findUnique({
    where: { id: socialAccountId },
    include: { youtubeDetail: true },
  });

  if (!account) {
    throw new Error("YouTube social account not found.");
  }

  // Try to get a working access token
  let accessToken = account.accessToken;

  // If token is expired and we have a refresh token, refresh it
  if (
    account.refreshToken &&
    account.tokenExpiresAt &&
    account.tokenExpiresAt.getTime() < Date.now()
  ) {
    try {
      const newToken = await refreshGoogleAccessToken(account.refreshToken);
      accessToken = newToken.access_token;

      const newTokenExpiresAt =
        typeof newToken.expires_in === "number"
          ? new Date(Date.now() + newToken.expires_in * 1000)
          : null;

      await prisma.socialAccount.update({
        where: { id: socialAccountId },
        data: {
          accessToken: newToken.access_token,
          refreshToken: newToken.refresh_token ?? null,
          tokenExpiresAt: newTokenExpiresAt,
        },
      });
    } catch {
      throw new Error(
        "YouTube token expired and refresh failed. Please reconnect YouTube.",
      );
    }
  }

  if (!accessToken) {
    throw new Error(
      "YouTube account is not connected. Reconnect YouTube first.",
    );
  }

  const channel = await fetchYouTubeChannel(accessToken);
  const latestVideos = await fetchLatestYouTubeVideos(accessToken, channel);

  const subscriberCount = Number(channel.statistics?.subscriberCount ?? "0");
  const videoCount = Number(channel.statistics?.videoCount ?? "0");
  const totalViewCount = channel.statistics?.viewCount ?? null;
  const performance = buildYouTubePerformanceMetrics(
    latestVideos as YouTubeVideoInsight[],
    Number.isFinite(subscriberCount) ? subscriberCount : 0,
  );
  const [demographics, channelAnalytics, topVideosLast30Days, contentBreakdown] =
    await Promise.all([
      fetchYouTubeAudienceDemographics(accessToken, channel.snippet?.publishedAt),
      fetchYouTubeChannelAnalytics(accessToken),
      fetchTopYouTubeVideosLast30Days(accessToken),
      buildYouTubeContentBreakdown(
        latestVideos as YouTubeVideoInsight[],
        accessToken,
      ),
    ]);

  // Update social account stats
  await prisma.socialAccount.update({
    where: { id: socialAccountId },
    data: {
      status: "CONNECTED",
      providerAccountId: channel.id,
      followersCount: Number.isFinite(subscriberCount) ? subscriberCount : null,
      mediaCount: Number.isFinite(videoCount) ? videoCount : null,
      lastSyncAt: new Date(),
    },
  });

  const channelInfo = {
    keywords: channel.brandingSettings?.channel?.keywords ?? null,
    defaultLanguage: channel.snippet?.defaultLanguage ?? null,
    hiddenSubscriberCount: channel.statistics?.hiddenSubscriberCount ?? false,
    topicIds: channel.topicDetails?.topicIds ?? [],
  };
  const metadata = {
    ...metadataObject(account.youtubeDetail?.metadata),
    channelInfo,
    performance,
    demographics,
    channelAnalytics,
    ...(contentBreakdown ? { contentBreakdown } : {}),
    ...(topVideosLast30Days ? { topVideosLast30Days } : {}),
  };

  // Upsert YouTube detail
  await prisma.youTubeAccountDetail.upsert({
    where: { socialAccountId },
    create: {
      socialAccountId,
      channelId: channel.id,
      channelTitle: channel.snippet?.title ?? null,
      channelCustomUrl: channel.snippet?.customUrl ?? null,
      channelDescription:
        channel.brandingSettings?.channel?.description ??
        channel.snippet?.description ??
        null,
      channelBannerUrl:
        channel.brandingSettings?.image?.bannerExternalUrl ?? null,
      channelCountry:
        channel.brandingSettings?.channel?.country ??
        channel.snippet?.country ??
        null,
      channelPublishedAt: channel.snippet?.publishedAt ?? null,
      subscriberCount: Number.isFinite(subscriberCount)
        ? subscriberCount
        : null,
      videoCount: Number.isFinite(videoCount) ? videoCount : null,
      totalViewCount,
      topicCategories: channel.topicDetails?.topicCategories ?? [],
      latestVideos,
      metadata,
    },
    update: {
      channelId: channel.id,
      channelTitle: channel.snippet?.title ?? null,
      channelCustomUrl: channel.snippet?.customUrl ?? null,
      channelDescription:
        channel.brandingSettings?.channel?.description ??
        channel.snippet?.description ??
        null,
      channelBannerUrl:
        channel.brandingSettings?.image?.bannerExternalUrl ?? null,
      channelCountry:
        channel.brandingSettings?.channel?.country ??
        channel.snippet?.country ??
        null,
      channelPublishedAt: channel.snippet?.publishedAt ?? null,
      subscriberCount: Number.isFinite(subscriberCount)
        ? subscriberCount
        : null,
      videoCount: Number.isFinite(videoCount) ? videoCount : null,
      totalViewCount,
      topicCategories: channel.topicDetails?.topicCategories ?? [],
      latestVideos,
      metadata,
    },
  });

  await recomputeInfluencerMetrics(account.userId);

  return {
    summary: {
      channelId: channel.id,
      channelTitle: channel.snippet?.title ?? null,
      latestVideosCount: latestVideos.length,
      subscriberCount: Number.isFinite(subscriberCount)
        ? subscriberCount
        : null,
      videoCount: Number.isFinite(videoCount) ? videoCount : null,
      performance,
      demographics,
      channelAnalytics,
      topVideosLast30DaysCount: topVideosLast30Days?.items.length ?? 0,
    },
  };
}

// ---------------------------------------------------------------------------
// Dynamic Date-Range Granular Analytics & CSV Export
// ---------------------------------------------------------------------------

export type YouTubeDetailedAnalyticsParams = {
  startDate?: string | undefined;
  endDate?: string | undefined;
  country?: string | undefined;
  trafficSource?: string | undefined;
  videoId?: string | undefined;
};

async function getValidYouTubeAccessToken(userId: string) {
  const prisma = await getPrisma();
  const account = await prisma.socialAccount.findUnique({
    where: {
      userId_platform: {
        userId,
        platform: "YOUTUBE",
      },
    },
    include: { youtubeDetail: true },
  });

  if (!account || account.status !== "CONNECTED") {
    throw new Error("No connected YouTube account found for this user.");
  }

  let accessToken = account.accessToken;
  if (
    account.refreshToken &&
    account.tokenExpiresAt &&
    account.tokenExpiresAt.getTime() < Date.now() + 60_000
  ) {
    const newToken = await refreshGoogleAccessToken(account.refreshToken);
    accessToken = newToken.access_token;
    const newTokenExpiresAt =
      typeof newToken.expires_in === "number"
        ? new Date(Date.now() + newToken.expires_in * 1000)
        : null;
    await prisma.socialAccount.update({
      where: { id: account.id },
      data: {
        accessToken,
        tokenExpiresAt: newTokenExpiresAt,
      },
    });
  }

  if (!accessToken) {
    throw new Error("YouTube access token is missing. Please reconnect YouTube.");
  }

  return { accessToken, account };
}

function isValidIsoDateOnly(value?: string): value is string {
  return Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value));
}

export async function fetchYouTubeDetailedAnalytics(
  userId: string,
  params: YouTubeDetailedAnalyticsParams = {},
) {
  const { accessToken, account } = await getValidYouTubeAccessToken(userId);

  const today = new Date();
  const endDateText = isValidIsoDateOnly(params.endDate)
    ? params.endDate
    : formatDateOnly(today);
  const defaultStart = new Date(today);
  defaultStart.setDate(defaultStart.getDate() - 27);
  let startDateText = isValidIsoDateOnly(params.startDate)
    ? params.startDate
    : formatDateOnly(defaultStart);

  const channelCreatedDate = account.youtubeDetail?.channelPublishedAt?.slice(0, 10);
  if (channelCreatedDate && isValidIsoDateOnly(channelCreatedDate) && startDateText < channelCreatedDate) {
    startDateText = channelCreatedDate;
  }

  const videoFilter = params.videoId?.trim() ? `video==${params.videoId.trim()}` : undefined;

  const buildUrl = (
    dimensions: string | undefined,
    metrics: string,
    sort?: string,
    maxResults?: string,
    filters?: string,
  ) => {
    const url = new URL("https://youtubeanalytics.googleapis.com/v2/reports");
    url.searchParams.set("ids", "channel==MINE");
    url.searchParams.set("startDate", startDateText);
    url.searchParams.set("endDate", endDateText);
    url.searchParams.set("metrics", metrics);
    if (dimensions) url.searchParams.set("dimensions", dimensions);
    if (sort) url.searchParams.set("sort", sort);
    if (maxResults) url.searchParams.set("maxResults", maxResults);
    const combinedFilters = [videoFilter, filters].filter(Boolean).join(";");
    if (combinedFilters) url.searchParams.set("filters", combinedFilters);
    return url.toString();
  };

  let activeToken = accessToken;
  let refreshPromise: Promise<string> | null = null;
  let authFailed = false;

  const ensureRefreshedToken = async () => {
    if (!account.refreshToken) {
      throw new Error("YouTube authorization expired. Please reconnect YouTube.");
    }
    if (!refreshPromise) {
      refreshPromise = (async () => {
        const newToken = await refreshGoogleAccessToken(account.refreshToken!);
        const nextToken = newToken.access_token;
        const prisma = await getPrisma();
        await prisma.socialAccount.update({
          where: { id: account.id },
          data: {
            accessToken: nextToken,
            tokenExpiresAt:
              typeof newToken.expires_in === "number"
                ? new Date(Date.now() + newToken.expires_in * 1000)
                : null,
          },
        });
        activeToken = nextToken;
        return nextToken;
      })();
    }
    return refreshPromise;
  };

  const fetchReport = async (url: string, retried = false): Promise<YouTubeAnalyticsReportResponse | null> => {
    try {
      return await fetchJsonWithInit<YouTubeAnalyticsReportResponse>(url, {
        headers: { Authorization: `Bearer ${activeToken}` },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isAuthErr =
        msg.includes("401") ||
        msg.toLowerCase().includes("unauthorized") ||
        msg.toLowerCase().includes("invalid authentication");

      if (isAuthErr && !retried && account.refreshToken) {
        try {
          await ensureRefreshedToken();
          return fetchReport(url, true);
        } catch (refreshErr) {
          logger.warn({ refreshErr }, "YouTube token refresh retry failed.");
        }
      }
      if (isAuthErr) {
        authFailed = true;
      }
      logger.warn({ err: msg, url }, "YouTube detailed analytics report failed.");
      return null;
    }
  };

  const parseDim2 = (data: YouTubeAnalyticsReportResponse | null) =>
    (data?.rows ?? [])
      .map((row) => {
        const key = String(row[0] ?? "").trim();
        if (!key) return null;
        return {
          key,
          views: safeInt(row[1]),
          estimatedMinutesWatched: safeInt(row[2]),
        };
      })
      .filter(
        (r): r is { key: string; views: number; estimatedMinutesWatched: number } =>
          r !== null,
      );

  const [
    coreSummaryData,
    impressionsData,
    dailyData,
    ageGenderData,
    countryData,
    trafficData,
    deviceData,
    osData,
    playbackData,
    subscribedData,
    sharingData,
    creatorContentData,
    perVideoData,
  ] = await Promise.all([
    fetchReport(
      buildUrl(
        undefined,
        "views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,subscribersGained,subscribersLost,likes,comments,shares",
      ),
    ),
    fetchReport(buildUrl(undefined, "impressions,impressionClickThroughRate")),
    fetchReport(
      buildUrl("day", "views,estimatedMinutesWatched,likes,comments,subscribersGained", "day", "365"),
    ),
    fetchReport(
      buildUrl("ageGroup,gender", "viewerPercentage", "-viewerPercentage", "25"),
    ),
    fetchReport(
      buildUrl("country", "views,estimatedMinutesWatched", "-views", "30"),
    ),
    fetchReport(
      buildUrl("insightTrafficSourceType", "views,estimatedMinutesWatched", "-views", "20"),
    ),
    fetchReport(
      buildUrl("deviceType", "views,estimatedMinutesWatched", "-views", "10"),
    ),
    fetchReport(
      buildUrl("operatingSystem", "views,estimatedMinutesWatched", "-views", "15"),
    ),
    fetchReport(
      buildUrl("insightPlaybackLocationType", "views,estimatedMinutesWatched", "-views", "15"),
    ),
    fetchReport(
      buildUrl("subscribedStatus", "views,estimatedMinutesWatched", "-views", "5"),
    ),
    fetchReport(buildUrl("sharingService", "shares", "-shares", "15")),
    fetchReport(
      buildUrl(
        "creatorContentType",
        "views,estimatedMinutesWatched,likes,comments,shares",
        "-views",
        "10",
      ),
    ),
    fetchReport(
      buildUrl(
        "video",
        "views,estimatedMinutesWatched,averageViewDuration,likes,comments,shares",
        "-views",
        "50",
      ),
    ),
  ]);

  if (authFailed && !coreSummaryData && !countryData) {
    throw new Error(
      "YouTube authorization expired or was revoked. Please disconnect and reconnect your YouTube account.",
    );
  }

  const countries = parseDim2(countryData).map((r) => ({
    country: r.key,
    views: r.views,
    estimatedMinutesWatched: r.estimatedMinutesWatched,
  }));

  const selectedCountry =
    params.country?.trim().toUpperCase() || countries[0]?.country || null;

  const trafficSources = parseDim2(trafficData).map((r) => ({
    sourceType: r.key,
    views: r.views,
    estimatedMinutesWatched: r.estimatedMinutesWatched,
  }));

  const selectedTrafficSource =
    params.trafficSource?.trim().toUpperCase() ||
    trafficSources[0]?.sourceType ||
    "YT_SEARCH";

  const [provinceData, cityData, trafficDetailData] = await Promise.all([
    selectedCountry
      ? fetchReport(
          buildUrl(
            "province",
            "views,estimatedMinutesWatched",
            "-views",
            "30",
            `country==${selectedCountry}`,
          ),
        )
      : Promise.resolve(null),
    selectedCountry
      ? fetchReport(
          buildUrl("city", "views", "-views", "25", `country==${selectedCountry}`),
        )
      : Promise.resolve(null),
    fetchReport(
      buildUrl(
        "insightTrafficSourceDetail",
        "views,estimatedMinutesWatched",
        "-views",
        "25",
        `insightTrafficSourceType==${selectedTrafficSource}`,
      ),
    ),
  ]);

  // Enrich per-video breakdown with video titles
  const videoRows = (perVideoData?.rows ?? [])
    .map((row) => {
      const id = String(row[0] ?? "").trim();
      if (!id) return null;
      return {
        id,
        views: safeInt(row[1]),
        estimatedMinutesWatched: safeInt(row[2]),
        averageViewDuration: round2(Number(row[3] ?? 0)),
        likes: safeInt(row[4]),
        comments: safeInt(row[5]),
        shares: safeInt(row[6]),
      };
    })
    .filter(
      (
        r,
      ): r is {
        id: string;
        views: number;
        estimatedMinutesWatched: number;
        averageViewDuration: number;
        likes: number;
        comments: number;
        shares: number;
      } => r !== null,
    );

  const videoTitleMap = new Map<string, string>();
  if (videoRows.length > 0) {
    try {
      const vUrl = new URL("https://www.googleapis.com/youtube/v3/videos");
      vUrl.searchParams.set("part", "snippet");
      vUrl.searchParams.set("id", videoRows.slice(0, 50).map((v) => v.id).join(","));
      const vRes = await fetchJsonWithInit<YouTubeVideoStatsResponse>(vUrl.toString(), {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      for (const item of vRes.items ?? []) {
        if (item.id && item.snippet?.title) {
          videoTitleMap.set(item.id, item.snippet.title);
        }
      }
    } catch {
      // Fallback to stored latestVideos titles
    }
  }

  const storedVideos = Array.isArray(account.youtubeDetail?.latestVideos)
    ? (account.youtubeDetail?.latestVideos as Array<{ id?: string; title?: string | null }>)
    : [];
  for (const sv of storedVideos) {
    if (sv.id && sv.title && !videoTitleMap.has(sv.id)) {
      videoTitleMap.set(sv.id, sv.title);
    }
  }

  const sumRow = coreSummaryData?.rows?.[0] ?? [];
  const impRow = impressionsData?.rows?.[0] ?? [];

  return {
    channelId: account.youtubeDetail?.channelId ?? account.providerAccountId,
    channelTitle: account.youtubeDetail?.channelTitle ?? null,
    dateRange: { startDate: startDateText, endDate: endDateText },
    filters: {
      country: selectedCountry,
      trafficSource: selectedTrafficSource,
      videoId: params.videoId?.trim() || null,
    },
    summary: {
      views: safeInt(sumRow[0]),
      estimatedMinutesWatched: safeInt(sumRow[1]),
      averageViewDuration: round2(Number(sumRow[2] ?? 0)),
      averageViewPercentage: round2(Number(sumRow[3] ?? 0)),
      subscribersGained: safeInt(sumRow[4]),
      subscribersLost: safeInt(sumRow[5]),
      likes: safeInt(sumRow[6]),
      comments: safeInt(sumRow[7]),
      shares: safeInt(sumRow[8]),
      impressions: safeInt(impRow[0]),
      impressionClickThroughRate: round2(Number(impRow[1] ?? 0)),
    },
    dailyTrend: (dailyData?.rows ?? []).map((row) => ({
      day: String(row[0] ?? ""),
      views: safeInt(row[1]),
      estimatedMinutesWatched: safeInt(row[2]),
      likes: safeInt(row[3]),
      comments: safeInt(row[4]),
      subscribersGained: safeInt(row[5]),
    })),
    ageGenderBreakdown: (ageGenderData?.rows ?? []).map((row) => ({
      ageGroup: String(row[0] ?? ""),
      gender: String(row[1] ?? ""),
      viewerPercentage: round2(Number(row[2] ?? 0)),
    })),
    countries,
    states: parseDim2(provinceData).map((r) => ({
      country: selectedCountry ?? "",
      province: r.key,
      views: r.views,
      estimatedMinutesWatched: r.estimatedMinutesWatched,
    })),
    cities: (cityData?.rows ?? []).map((row) => ({
      country: selectedCountry ?? "",
      city: String(row[0] ?? ""),
      views: safeInt(row[1]),
    })),
    trafficSources,
    trafficSourceDetails: parseDim2(trafficDetailData).map((r) => ({
      sourceType: selectedTrafficSource,
      detail: r.key,
      views: r.views,
      estimatedMinutesWatched: r.estimatedMinutesWatched,
    })),
    deviceBreakdown: parseDim2(deviceData).map((r) => ({
      deviceType: r.key,
      views: r.views,
      estimatedMinutesWatched: r.estimatedMinutesWatched,
    })),
    operatingSystemBreakdown: parseDim2(osData).map((r) => ({
      operatingSystem: r.key,
      views: r.views,
      estimatedMinutesWatched: r.estimatedMinutesWatched,
    })),
    playbackLocations: parseDim2(playbackData).map((r) => ({
      locationType: r.key,
      views: r.views,
      estimatedMinutesWatched: r.estimatedMinutesWatched,
    })),
    subscribedStatusBreakdown: parseDim2(subscribedData).map((r) => ({
      subscribedStatus: r.key,
      views: r.views,
      estimatedMinutesWatched: r.estimatedMinutesWatched,
    })),
    sharingServices: (sharingData?.rows ?? []).map((row) => ({
      service: String(row[0] ?? ""),
      shares: safeInt(row[1]),
    })),
    creatorContentTypeBreakdown: (creatorContentData?.rows ?? []).map((row) => ({
      contentType: String(row[0] ?? ""),
      views: safeInt(row[1]),
      estimatedMinutesWatched: safeInt(row[2]),
      likes: safeInt(row[3]),
      comments: safeInt(row[4]),
      shares: safeInt(row[5]),
    })),
    perVideoBreakdown: videoRows.map((v) => ({
      ...v,
      title: videoTitleMap.get(v.id) ?? v.id,
      url: `https://www.youtube.com/watch?v=${v.id}`,
    })),
  };
}

function csvCell(value: unknown): string {
  const s = String(value ?? "");
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildYouTubeAnalyticsCsv(
  report: Awaited<ReturnType<typeof fetchYouTubeDetailedAnalytics>>,
): string {
  const lines: string[] = [];
  const pushRow = (...cells: unknown[]) => lines.push(cells.map(csvCell).join(","));
  const pushBlank = () => lines.push("");
  const pushSection = <T>(
    title: string,
    headers: string[],
    rows: T[],
    mapRow: (row: T) => unknown[],
  ) => {
    if (rows.length === 0) return;
    pushBlank();
    pushRow(title);
    pushRow(...headers);
    for (const row of rows) {
      pushRow(...mapRow(row));
    }
  };

  // Report Header
  pushRow("YOUTUBE ANALYTICS REPORT");
  pushRow("Channel", report.channelTitle ?? report.channelId ?? "N/A");
  pushRow("Date Range", `${report.dateRange.startDate} to ${report.dateRange.endDate}`);
  pushRow("Generated At", new Date().toISOString());
  if (report.filters.country) pushRow("Country Filter", report.filters.country);
  if (report.filters.trafficSource) pushRow("Traffic Source Filter", report.filters.trafficSource);
  if (report.filters.videoId) pushRow("Video Filter", report.filters.videoId);

  // 1. Summary KPIs
  pushSection(
    "1. CHANNEL SUMMARY",
    ["Metric", "Value"],
    [
      ["Total Views", report.summary.views],
      ["Watch Time (Minutes)", report.summary.estimatedMinutesWatched],
      ["Average View Duration (Seconds)", report.summary.averageViewDuration],
      ["Average Retention (%)", `${report.summary.averageViewPercentage}%`],
      ["Impressions", report.summary.impressions],
      ["Click-Through Rate (CTR %)", `${report.summary.impressionClickThroughRate}%`],
      ["Likes", report.summary.likes],
      ["Comments", report.summary.comments],
      ["Shares", report.summary.shares],
      ["Subscribers Gained", report.summary.subscribersGained],
      ["Subscribers Lost", report.summary.subscribersLost],
    ],
    (r) => r,
  );

  // 2. Audience Age & Gender
  pushSection(
    "2. AUDIENCE AGE & GENDER",
    ["Age Group", "Gender", "Viewer Share (%)"],
    report.ageGenderBreakdown,
    (r) => [r.ageGroup.replace(/^age/i, ""), r.gender, `${r.viewerPercentage}%`],
  );

  // 3. Location Breakdown
  pushSection(
    "3. TOP COUNTRIES",
    ["Country", "Views", "Watch Time (Minutes)"],
    report.countries,
    (r) => [r.country, r.views, r.estimatedMinutesWatched],
  );

  pushSection(
    `4. STATES / REGIONS (${report.filters.country ?? "Selected Country"})`,
    ["Country", "State / Province", "Views", "Watch Time (Minutes)"],
    report.states,
    (r) => [r.country, r.province, r.views, r.estimatedMinutesWatched],
  );

  pushSection(
    `5. CITIES (${report.filters.country ?? "Selected Country"})`,
    ["Country", "City", "Views"],
    report.cities,
    (r) => [r.country, r.city, r.views],
  );

  // 4. Traffic Sources & Details
  pushSection(
    "6. TRAFFIC SOURCES",
    ["Traffic Source", "Views", "Watch Time (Minutes)"],
    report.trafficSources,
    (r) => [r.sourceType.replace(/_/g, " "), r.views, r.estimatedMinutesWatched],
  );

  pushSection(
    `7. TRAFFIC SOURCE DETAILS (${report.filters.trafficSource ?? "Selected Source"})`,
    ["Source Type", "Keyword / Referring Source", "Views", "Watch Time (Minutes)"],
    report.trafficSourceDetails,
    (r) => [r.sourceType.replace(/_/g, " "), r.detail, r.views, r.estimatedMinutesWatched],
  );

  // 5. Device, OS, Playback & Subscription
  pushSection(
    "8. DEVICE BREAKDOWN",
    ["Device Type", "Views", "Watch Time (Minutes)"],
    report.deviceBreakdown,
    (r) => [r.deviceType, r.views, r.estimatedMinutesWatched],
  );

  pushSection(
    "9. OPERATING SYSTEMS",
    ["Operating System", "Views", "Watch Time (Minutes)"],
    report.operatingSystemBreakdown,
    (r) => [r.operatingSystem, r.views, r.estimatedMinutesWatched],
  );

  pushSection(
    "10. PLAYBACK LOCATIONS",
    ["Playback Location", "Views", "Watch Time (Minutes)"],
    report.playbackLocations,
    (r) => [r.locationType.replace(/_/g, " "), r.views, r.estimatedMinutesWatched],
  );

  pushSection(
    "11. SUBSCRIBER STATUS",
    ["Status", "Views", "Watch Time (Minutes)"],
    report.subscribedStatusBreakdown,
    (r) => [
      r.subscribedStatus === "SUBSCRIBED" ? "Subscribed" : "Non-Subscribed",
      r.views,
      r.estimatedMinutesWatched,
    ],
  );

  pushSection(
    "12. SHARING SERVICES",
    ["Platform / App", "Shares"],
    report.sharingServices,
    (r) => [r.service.replace(/_/g, " "), r.shares],
  );

  pushSection(
    "13. CONTENT TYPE BREAKDOWN",
    ["Content Type", "Views", "Watch Time (Minutes)", "Likes", "Comments", "Shares"],
    report.creatorContentTypeBreakdown,
    (r) => [r.contentType, r.views, r.estimatedMinutesWatched, r.likes, r.comments, r.shares],
  );

  // 6. Per-Video Performance
  pushSection(
    "14. PER-VIDEO PERFORMANCE",
    [
      "Video Title",
      "Views",
      "Watch Time (Minutes)",
      "Avg View Duration (Sec)",
      "Likes",
      "Comments",
      "Shares",
      "Video URL",
    ],
    report.perVideoBreakdown,
    (r) => [
      r.title,
      r.views,
      r.estimatedMinutesWatched,
      r.averageViewDuration,
      r.likes,
      r.comments,
      r.shares,
      r.url,
    ],
  );

  // 7. Daily Trend
  pushSection(
    "15. DAILY TREND",
    ["Date", "Views", "Watch Time (Minutes)", "Likes", "Comments", "Subscribers Gained"],
    report.dailyTrend,
    (r) => [
      r.day,
      r.views,
      r.estimatedMinutesWatched,
      r.likes,
      r.comments,
      r.subscribersGained,
    ],
  );

  // UTF-8 BOM ensures Excel opens titles/emojis cleanly
  return `\uFEFF${lines.join("\r\n")}`;
}
