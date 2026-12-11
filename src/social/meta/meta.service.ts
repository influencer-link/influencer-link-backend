import { envConfig } from "../../utils/env.js";
import { Prisma } from "@prisma/client";
import { markWizardSocialSectionSaved } from "../../influencer/onboarding.service.js";
import { recomputeInfluencerMetrics } from "../../influencer/metrics.service.js";
import { getPrisma } from "../../utils/prisma.js";
import { fetchJson } from "../social.utils.js";
import { logger } from "../../utils/logger.js";
import { enqueueSocialBackfillDays } from "../oci-queue.service.js";
import type {
  MetaTokenResponse,
  MetaPage,
  InstagramAccountDetails,
  InstagramMediaResponse,
  InstagramMediaInsightsResponse,
  FacebookPagePostsResponse,
  FacebookPostInsightsResponse,
} from "./meta.schema.js";
import {
  breakdownRows as parseBreakdownRows,
  buildInstagramInsightRequests,
  classifyMetaApiError,
  filterItemsByDateRange,
  graphDateRangeParams,
  insightSeries as parseInsightSeries,
  insightTotal,
  sanitizeMetaPayload,
  type MetaAnalyticsErrorCode,
} from "./meta.analytics.utils.js";

type MetaTopContentItem = {
  id: string;
  format?: "reel" | "carousel" | "image" | "video" | "photo_link" | null;
  title: string | null;
  caption: string | null;
  thumbnailUrl: string | null;
  publishedAt: string | null;
  url: string | null;
  metrics: {
    reach: number | null;
    engagement: number | null;
    likes: number | null;
    comments: number | null;
    shares: number | null;
    saves: number | null;
  };
};

type MetaTopContentSnapshot = {
  items: MetaTopContentItem[];
  refreshedAt: string;
};

type MetaPlatformAnalytics = {
  avgReach: number | null;
  reachLast30Days: number | null;
  reachLast28Days: number | null;
  viewsLast30Days: number | null;
  pageViewsLast28Days: number | null;
  accountsEngagedLast30Days: number | null;
  accountsEngagedLast28Days: number | null;
  reachEngagementRate: number | null;
  avgReelsReach: number | null;
  avgCarouselReach: number | null;
  avgImageReach: number | null;
  avgVideoPostReach: number | null;
  avgPhotoLinkPostReach: number | null;
};

function metadataObject(value: Prisma.JsonValue | null | undefined): Prisma.JsonObject {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Prisma.JsonObject
    : {};
}

function rankMetaContent(items: MetaTopContentItem[]) {
  return items
    .sort((a, b) => {
      const reachDifference = (b.metrics.reach ?? -1) - (a.metrics.reach ?? -1);
      if (reachDifference !== 0) return reachDifference;
      const engagementDifference =
        (b.metrics.engagement ?? -1) - (a.metrics.engagement ?? -1);
      if (engagementDifference !== 0) return engagementDifference;
      return (b.publishedAt ?? "").localeCompare(a.publishedAt ?? "");
    })
    .slice(0, 25);
}

function average(values: Array<number | null>): number | null {
  const valid = values.filter((value): value is number => value != null);
  if (valid.length === 0) return null;
  return Math.round(valid.reduce((sum, value) => sum + value, 0) / valid.length);
}

function buildMetaPlatformAnalytics(
  platform: "INSTAGRAM" | "FACEBOOK",
  topContent: MetaTopContentSnapshot,
  kpis: Record<string, number | null>,
): MetaPlatformAnalytics {
  const reachItems = topContent.items
    .map((item) => item.metrics.reach)
    .filter((value): value is number => value != null);
  const formatReach = (format: MetaTopContentItem["format"]) =>
    average(
      topContent.items
        .filter((item) => item.format === format)
        .map((item) => item.metrics.reach),
    );
  const reachLast30Days = kpis.reach ?? kpis.uniqueMediaViews ?? null;
  const reachLast28Days = kpis.reach ?? kpis.uniqueMediaViews ?? null;
  const accountsEngaged = kpis.engagement ?? null;
  const engagementReach = platform === "INSTAGRAM" ? reachLast30Days : reachLast28Days;
  const reachEngagementRate =
    accountsEngaged != null && engagementReach != null && engagementReach > 0
      ? Math.round((accountsEngaged / engagementReach) * 10000) / 100
      : null;

  return {
    avgReach: average(reachItems),
    reachLast30Days: platform === "INSTAGRAM" ? reachLast30Days : null,
    reachLast28Days: platform === "FACEBOOK" ? reachLast28Days : null,
    viewsLast30Days: platform === "INSTAGRAM" ? (kpis.views ?? null) : null,
    pageViewsLast28Days: platform === "FACEBOOK" ? (kpis.profileViews ?? kpis.views ?? null) : null,
    accountsEngagedLast30Days: platform === "INSTAGRAM" ? accountsEngaged : null,
    accountsEngagedLast28Days: platform === "FACEBOOK" ? accountsEngaged : null,
    reachEngagementRate,
    avgReelsReach: platform === "INSTAGRAM" ? formatReach("reel") : null,
    avgCarouselReach: platform === "INSTAGRAM" ? formatReach("carousel") : null,
    avgImageReach: platform === "INSTAGRAM" ? formatReach("image") : null,
    avgVideoPostReach: platform === "FACEBOOK" ? formatReach("video") : null,
    avgPhotoLinkPostReach: platform === "FACEBOOK" ? formatReach("photo_link") : null,
  };
}

async function fetchInstagramMediaInsights(mediaId: string, accessToken: string) {
  const response = await fetchMetaRaw(`/${mediaId}/insights`, accessToken, {
    metric: "reach,saved,shares,total_interactions",
  });
  if (response.success) {
    const data = response.data as InstagramMediaInsightsResponse;
    return {
      reach: insightTotal(data, ["reach"]),
      engagement: insightTotal(data, ["total_interactions"]),
      saves: insightTotal(data, ["saved"]),
      shares: insightTotal(data, ["shares"]),
    };
  }
  logger.warn(
    { mediaId, errorCode: response.errorCode },
    "Instagram post insights unavailable.",
  );
  return { reach: null, engagement: null, saves: null, shares: null };
}

export async function fetchInstagramTopPerformingContent(
  instagramAccountId: string,
  accessToken: string,
): Promise<MetaTopContentSnapshot> {
  const media = await fetchInstagramMedia(instagramAccountId, accessToken, 25);
  const enriched: MetaTopContentItem[] = [];

  for (let index = 0; index < media.length; index += 5) {
    const batch = media.slice(index, index + 5);
    const results = await Promise.all(
      batch.map(async (post) => {
        const insights = await fetchInstagramMediaInsights(post.id, accessToken);
        const likes = typeof post.like_count === "number" ? post.like_count : null;
        const comments =
          typeof post.comments_count === "number" ? post.comments_count : null;
        const format: MetaTopContentItem["format"] =
          post.media_product_type === "REELS" || post.media_type === "REELS"
            ? "reel"
            : post.media_type === "CAROUSEL_ALBUM"
              ? "carousel"
              : "image";
        return {
          id: post.id,
          format,
          title: null,
          caption: post.caption ?? null,
          thumbnailUrl: post.thumbnail_url ?? post.media_url ?? null,
          publishedAt: post.timestamp ?? null,
          url: post.permalink ?? null,
          metrics: {
            reach: insights.reach,
            engagement: insights.engagement,
            likes,
            comments,
            shares: insights.shares,
            saves: insights.saves,
          },
        };
      }),
    );
    enriched.push(...results);
  }

  return {
    items: rankMetaContent(enriched),
    refreshedAt: new Date().toISOString(),
  };
}

export async function fetchFacebookPageStats(
  pageId: string,
  pageAccessToken: string,
) {
  const response = await fetchMetaJson<{
    fan_count?: number;
    followers_count?: number;
  }>(
    `/${pageId}`,
    pageAccessToken,
    { fields: "fan_count,followers_count" },
  );
  const postsResponse = await fetchMetaJson<{ data?: unknown[] }>(
    `/${pageId}/posts`,
    pageAccessToken,
    { limit: "25" },
  );

  const followersCount =
  numberOrNull(response.followers_count) ??
  numberOrNull(response.fan_count);

  return {
    followersCount,
    mediaCount: postsResponse.data?.length ?? null,
  };
}

async function fetchFacebookPostInsights(postId: string, accessToken: string) {
  const response = await fetchMetaRaw(`/${postId}/insights`, accessToken, {
    metric: "post_total_media_view_unique,post_engaged_users",
    period: "lifetime",
  });
  if (response.success) {
    const data = response.data as FacebookPostInsightsResponse;
    return {
      reach: insightTotal(data, ["post_total_media_view_unique"]),
      engagement: insightTotal(data, ["post_engaged_users"]),
    };
  }
  logger.warn(
    { postId, errorCode: response.errorCode },
    "Facebook Page post insights unavailable.",
  );
  return { reach: null, engagement: null };
}

export async function fetchFacebookTopPerformingContent(
  pageId: string,
  pageAccessToken: string,
): Promise<MetaTopContentSnapshot> {
  const response = await fetchMetaJson<FacebookPagePostsResponse>(
    `/${pageId}/posts`,
    pageAccessToken,
    {
      fields: "id,message,full_picture,permalink_url,created_time,attachments,shares,likes.summary(true),comments.summary(true)",
      limit: "25",
    },
  );
  const posts = response.data ?? [];
  const enriched: MetaTopContentItem[] = [];

  for (let index = 0; index < posts.length; index += 5) {
    const batch = posts.slice(index, index + 5);
    const results = await Promise.all(
      batch.map(async (post) => {
        const insights = await fetchFacebookPostInsights(post.id, pageAccessToken);
        const likes = post.likes?.summary?.total_count ?? null;
        const comments = post.comments?.summary?.total_count ?? null;
        const shares = post.shares?.count ?? null;
        const attachmentType = post.attachments?.data?.[0]?.type?.toLowerCase() ?? "";
        const format: MetaTopContentItem["format"] =
          attachmentType === "video" || attachmentType.includes("video")
          ? "video"
          : "photo_link";
        return {
          id: post.id,
          format,
          title: null,
          caption: post.message ?? null,
          thumbnailUrl: post.full_picture ?? null,
          publishedAt: post.created_time ?? null,
          url: post.permalink_url ?? null,
          metrics: {
            reach: insights.reach,
            engagement: insights.engagement,
            likes,
            comments,
            shares,
            saves: null,
          },
        };
      }),
    );
    enriched.push(...results);
  }

  return {
    items: rankMetaContent(enriched),
    refreshedAt: new Date().toISOString(),
  };
}

export function getMetaScopes() {
  return envConfig.META_SCOPES.split(",")
    .map((scope) => scope.trim())
    .filter(Boolean);
}

export function getMetaApiUrl(path: string) {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `https://graph.facebook.com/${envConfig.META_API_VERSION}${normalizedPath}`;
}

export async function exchangeCodeForToken(code: string, redirectUri: string) {
  const url = new URL(getMetaApiUrl("/oauth/access_token"));
  url.searchParams.set("client_id", envConfig.META_APP_ID);
  url.searchParams.set("client_secret", envConfig.META_APP_SECRET);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("code", code);

  return fetchJson<MetaTokenResponse>(url.toString());
}

export async function fetchMetaProfile(accessToken: string) {
  return fetchMetaJson<{ id: string; name?: string }>(
    "/me",
    accessToken,
    { fields: "id,name" },
  );
}

export async function fetchMetaPages(accessToken: string) {
  const response = await fetchMetaJson<{ data?: MetaPage[] }>(
    "/me/accounts",
    accessToken,
    { fields: "id,name,access_token,instagram_business_account{id,username,name}" },
  );
  return response.data ?? [];
}

export async function fetchInstagramAccountDetails(
  instagramAccountId: string,
  userAccessToken: string,
) {
  return fetchMetaJson<InstagramAccountDetails>(
    `/${instagramAccountId}`,
    userAccessToken,
    { fields: "id,username,name,followers_count,media_count" },
  );
}

export async function fetchInstagramMedia(
  instagramAccountId: string,
  accessToken: string,
  limit = 12,
) {
  const response = await fetchMetaJson<InstagramMediaResponse>(
    `/${instagramAccountId}/media`,
    accessToken,
    {
      fields: "id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count",
      limit: String(limit),
    },
  );
  return response.data ?? [];
}

// ---------------------------------------------------------------------------
// Sync (first connect — exchange code for tokens and fetch everything)
// ---------------------------------------------------------------------------

export async function syncMetaConnection(
  userId: string,
  code: string,
  redirectUri = envConfig.META_REDIRECT_URI,
) {
  const prisma = await getPrisma();
  const token = await exchangeCodeForToken(code, redirectUri);
  const profile = await fetchMetaProfile(token.access_token);
  const pages = await fetchMetaPages(token.access_token);

  const pagesWithInstagram = pages.filter(
    (page) => page.instagram_business_account?.id && page.access_token,
  );

  const selectedPage = pagesWithInstagram[0] ?? pages[0] ?? null;
  let instagramDetails: InstagramAccountDetails | null = null;

  if (
    selectedPage?.instagram_business_account?.id &&
    selectedPage.access_token
  ) {
    instagramDetails = await fetchInstagramAccountDetails(
      selectedPage.instagram_business_account.id,
      token.access_token,
    );
  }

  // const accountType = instagramDetails?.account_type?.toUpperCase() ?? "";
  // const isBusinessAccount = accountType === "BUSINESS";
  // const isCreatorAccount = accountType === "CREATOR";
  const isBusinessAccount = false;
  const isCreatorAccount = false;
  const canReadInsights = Boolean(instagramDetails);
  const tokenExpiresAt =
    typeof token.expires_in === "number"
      ? new Date(Date.now() + token.expires_in * 1000)
      : null;

  // Fetch latest media on initial connect
  let latestMedia: Awaited<ReturnType<typeof fetchInstagramMedia>> = [];
  if (
    instagramDetails?.id &&
    selectedPage?.access_token
  ) {
    try {
      latestMedia = await fetchInstagramMedia(
        instagramDetails.id,
        token.access_token,
      );
    } catch (error) {
      logger.warn({ error, userId }, "Instagram media fetch failed during connect.");
    }
  }

  let facebookStats = {
    followersCount: null as number | null,
    mediaCount: null as number | null,
  };

  if (selectedPage?.id && selectedPage.access_token) {
    try {
      facebookStats = await fetchFacebookPageStats(
        selectedPage.id,
        selectedPage.access_token,
      );
    } catch (error) {
      logger.warn(
        { error, userId },
        "Facebook Page stats fetch failed during connect.",
      );
    }
  }

  let instagramTopContent: MetaTopContentSnapshot | null = null;
  if (instagramDetails?.id && selectedPage?.access_token) {
    try {
      instagramTopContent = await fetchInstagramTopPerformingContent(
        instagramDetails.id,
        token.access_token,
      );
    } catch (error) {
      logger.warn(
        { error, userId },
        "Instagram top content fetch failed during connect.",
      );
    }
  }

  let facebookTopContent: MetaTopContentSnapshot | null = null;
  if (selectedPage?.id && selectedPage.access_token) {
    try {
      facebookTopContent = await fetchFacebookTopPerformingContent(
        selectedPage.id,
        selectedPage.access_token,
      );
    } catch (error) {
      logger.warn(
        { error, userId },
        "Facebook Page top content fetch failed during connect.",
      );
    }
  }

  let instagramAnalytics: MetaPlatformAnalytics | null = null;
  if (instagramDetails?.id) {
    try {
      const until = new Date().toISOString().slice(0, 10);
      const sinceDate = new Date(`${until}T00:00:00.000Z`);
      sinceDate.setUTCDate(sinceDate.getUTCDate() - 29);
      const analytics = await fetchAllInstagramData(
        instagramDetails.id,
        token.access_token,
        sinceDate.toISOString().slice(0, 10),
        until,
      );
      if (instagramTopContent) {
        instagramAnalytics = buildMetaPlatformAnalytics(
          "INSTAGRAM",
          instagramTopContent,
          analytics.kpis as unknown as Record<string, number | null>,
        );
      }
    } catch (error) {
      logger.warn({ error, userId }, "Instagram account analytics fetch failed during connect.");
    }
  }

  let facebookAnalytics: MetaPlatformAnalytics | null = null;
  if (selectedPage?.id && selectedPage.access_token) {
    try {
      const until = new Date().toISOString().slice(0, 10);
      const sinceDate = new Date(`${until}T00:00:00.000Z`);
      sinceDate.setUTCDate(sinceDate.getUTCDate() - 27);
      const analytics = await fetchAllFacebookData(
        selectedPage.id,
        selectedPage.access_token,
        sinceDate.toISOString().slice(0, 10),
        until,
      );
      if (facebookTopContent) {
        facebookAnalytics = buildMetaPlatformAnalytics(
          "FACEBOOK",
          facebookTopContent,
          analytics.kpis as unknown as Record<string, number | null>,
        );
      }
    } catch (error) {
      logger.warn({ error, userId }, "Facebook account analytics fetch failed during connect.");
    }
  }

  // Persist Facebook Page and Instagram as separate platform connections.
  const { facebookAccount, instagramAccount } =
    await prisma.$transaction(async (tx) => {
      // ── Facebook Page ──────────────────────────────────────────────
      const facebookAccount =
        selectedPage?.id && selectedPage.access_token
          ? await tx.socialAccount.upsert({
              where: {
                userId_platform: {
                  userId,
                  platform: "FACEBOOK",
                },
              },
              create: {
                userId,
                platform: "FACEBOOK",
                status: "CONNECTED",
                providerAccountId: selectedPage.id,
                accessToken: token.access_token,
                tokenExpiresAt,
                scopes: getMetaScopes(),
                followersCount: facebookStats.followersCount,
                mediaCount: facebookStats.mediaCount,
                connectedAt: new Date(),
                lastSyncAt: new Date(),
              },
              update: {
                status: "CONNECTED",
                providerAccountId: selectedPage.id,
                accessToken: token.access_token,
                tokenExpiresAt,
                scopes: getMetaScopes(),
                connectedAt: new Date(),
                lastSyncAt: new Date(),
                followersCount: facebookStats.followersCount,
                mediaCount: facebookStats.mediaCount,
              },
            })
          : null;

      if (facebookAccount && selectedPage) {
        const existingMetaDetail = await tx.metaAccountDetail.findUnique({
          where: { socialAccountId: facebookAccount.id },
          select: { metadata: true },
        });
        const metadata = {
          ...metadataObject(existingMetaDetail?.metadata),
          profile,
          selectedPageId: selectedPage.id,
          ...(facebookAnalytics ? { platformAnalytics: facebookAnalytics } : {}),
          ...(facebookTopContent
            ? { topPerformingContent: facebookTopContent }
            : {}),
        };
        await tx.metaAccountDetail.upsert({
          where: {
            socialAccountId: facebookAccount.id,
          },
          create: {
            socialAccountId: facebookAccount.id,
            fbUserId: profile.id,
            pageId: selectedPage.id,
            pageName: selectedPage.name,
            pageAccessToken: selectedPage.access_token!,
            instagramAccountId: null,
            metadata,
          },
          update: {
            fbUserId: profile.id,
            pageId: selectedPage.id,
            pageName: selectedPage.name,
            pageAccessToken: selectedPage.access_token!,
            metadata,
          },
        });
      }

      // ── Instagram ──────────────────────────────────────────────────
      const instagramAccount = instagramDetails
        ? await tx.socialAccount.upsert({
            where: {
              userId_platform: {
                userId,
                platform: "INSTAGRAM",
              },
            },
            create: {
              userId,
              platform: "INSTAGRAM",
              status: "CONNECTED",
              providerAccountId: instagramDetails.id,
              accessToken: token.access_token,
              tokenExpiresAt,
              scopes: getMetaScopes(),
              followersCount: instagramDetails.followers_count ?? null,
              mediaCount: instagramDetails.media_count ?? null,
              connectedAt: new Date(),
              lastSyncAt: new Date(),
            },
            update: {
              status: "CONNECTED",
              providerAccountId: instagramDetails.id,
              accessToken: token.access_token,
              tokenExpiresAt,
              scopes: getMetaScopes(),
              followersCount: instagramDetails.followers_count ?? null,
              mediaCount: instagramDetails.media_count ?? null,
              connectedAt: new Date(),
              lastSyncAt: new Date(),
            },
          })
        : null;

      if (instagramAccount && instagramDetails) {
        const existingMetaDetail = await tx.metaAccountDetail.findUnique({
          where: { socialAccountId: instagramAccount.id },
          select: { metadata: true },
        });
        const metadata = {
          ...metadataObject(existingMetaDetail?.metadata),
          profile,
          selectedPageId: selectedPage?.id ?? null,
          ...(instagramAnalytics ? { platformAnalytics: instagramAnalytics } : {}),
          ...(instagramTopContent
            ? { topPerformingContent: instagramTopContent }
            : {}),
        };
        await tx.metaAccountDetail.upsert({
          where: {
            socialAccountId: instagramAccount.id,
          },
          create: {
            socialAccountId: instagramAccount.id,
            fbUserId: profile.id,
            pageId: selectedPage?.id ?? null,
            pageName: selectedPage?.name ?? null,
            pageAccessToken: selectedPage?.access_token ?? null,
            instagramAccountId: instagramDetails.id,
            instagramHandle: instagramDetails.username ?? null,
            instagramName: instagramDetails.name ?? null,
            accountType: null,
            isBusinessAccount: false,
            isCreatorAccount: false,
            canReadInsights: true,
            latestMedia:
              latestMedia.length > 0 ? latestMedia : Prisma.DbNull,
            metadata,
          },
          update: {
            fbUserId: profile.id,
            pageId: selectedPage?.id ?? null,
            pageName: selectedPage?.name ?? null,
            pageAccessToken: selectedPage?.access_token ?? null,
            instagramAccountId: instagramDetails.id,
            instagramHandle: instagramDetails.username ?? null,
            instagramName: instagramDetails.name ?? null,
            accountType: null,
            isBusinessAccount: false,
            isCreatorAccount: false,
            canReadInsights: true,
            latestMedia:
              latestMedia.length > 0 ? latestMedia : Prisma.DbNull,
            metadata,
          },
        });
      }

      return { facebookAccount, instagramAccount };
    });


  await markWizardSocialSectionSaved(userId);
  await recomputeInfluencerMetrics(userId);

  if (facebookAccount) {
    void enqueueSocialBackfillDays(
      { userId, socialAccountId: facebookAccount.id, platform: "FACEBOOK" },
      90,
    ).catch((err) => {
      logger.warn({ err, userId }, "Failed to enqueue Facebook 90-day OCI backfill.");
    });
  }
  if (instagramAccount) {
    void enqueueSocialBackfillDays(
      { userId, socialAccountId: instagramAccount.id, platform: "INSTAGRAM" },
      90,
    ).catch((err) => {
      logger.warn({ err, userId }, "Failed to enqueue Instagram 90-day OCI backfill.");
    });
  }

  return {
    accounts: {
      facebook: facebookAccount,
      instagram: instagramAccount,
    },
    summary: {
      pageCount: pages.length,
      pagesWithInstagramCount: pagesWithInstagram.length,
      hasFacebookPage: Boolean(facebookAccount),
      hasInstagramProfessionalAccount: Boolean(instagramAccount),
      canReadInsights,
      selectedPageName: selectedPage?.name ?? null,
      instagramHandle:
        instagramDetails?.username ??
        selectedPage?.instagram_business_account?.username ??
        null,
      latestMediaCount: latestMedia.length,
    },
  };
}

// ---------------------------------------------------------------------------
// Refresh (re-fetch data using existing tokens)
// ---------------------------------------------------------------------------

export async function refreshMetaConnection(socialAccountId: string) {
  const prisma = await getPrisma();
  const account = await prisma.socialAccount.findUnique({
    where: { id: socialAccountId },
    include: { metaDetail: true },
  });

  if (!account?.accessToken) {
    throw new Error("Meta account is not connected. Reconnect Meta first.");
  }

  const metaDetail = account.metaDetail;
  if (account.platform === "FACEBOOK") {
  if (!metaDetail?.pageId || !metaDetail.pageAccessToken) {
    throw new Error(
      "Facebook Page access is missing. Reconnect Meta and grant Page permissions.",
    );
  }

  const [topContent, pageStats] = await Promise.all([
    fetchFacebookTopPerformingContent(
      metaDetail.pageId,
      metaDetail.pageAccessToken,
    ),
    fetchFacebookPageStats(
      metaDetail.pageId,
      metaDetail.pageAccessToken,
    ),
  ]);

  let facebookAnalytics: MetaPlatformAnalytics | null = null;
  try {
    const until = new Date().toISOString().slice(0, 10);
    const sinceDate = new Date(`${until}T00:00:00.000Z`);
    sinceDate.setUTCDate(sinceDate.getUTCDate() - 27);
    const analytics = await fetchAllFacebookData(
      metaDetail.pageId,
      metaDetail.pageAccessToken,
      sinceDate.toISOString().slice(0, 10),
      until,
    );
    facebookAnalytics = buildMetaPlatformAnalytics(
      "FACEBOOK",
      topContent,
      analytics.kpis as unknown as Record<string, number | null>,
    );
  } catch (error) {
    logger.warn({ error, accountId: account.id }, "Facebook account analytics fetch failed during resync.");
  }

  await prisma.metaAccountDetail.update({
    where: { socialAccountId },
    data: {
      metadata: {
        ...metadataObject(metaDetail.metadata),
        topPerformingContent: topContent,
        ...(facebookAnalytics ? { platformAnalytics: facebookAnalytics } : {}),
      },
    },
  });

  await prisma.socialAccount.update({
    where: { id: socialAccountId },
    data: {
      status: "CONNECTED",
      followersCount: pageStats.followersCount,
      mediaCount: pageStats.mediaCount,
      lastSyncAt: new Date(),
    },
  });

  await recomputeInfluencerMetrics(account.userId);

  return {
    summary: {
      pageName: metaDetail.pageName,
      followersCount: pageStats.followersCount,
      mediaCount: pageStats.mediaCount,
      topPostsCount: topContent.items.length,
    },
  };
}
}


type MetaFetchResult = {
  success: boolean;
  data: unknown;
  error?: string;
  errorCode?: MetaAnalyticsErrorCode;
  retryAfterSeconds?: number;
};

type GraphObject = Record<string, unknown>;

const isGraphObject = (value: unknown): value is GraphObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const META_REQUEST_TIMEOUT_MS = 15_000;

function numberOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function retryAfterSeconds(header: string | null) {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, Math.ceil(seconds));
  const timestamp = Date.parse(header);
  return Number.isNaN(timestamp)
    ? undefined
    : Math.max(0, Math.ceil((timestamp - Date.now()) / 1000));
}

async function requestMetaUrl(url: URL, accessToken: string): Promise<MetaFetchResult> {
  url.searchParams.delete("access_token");
  url.searchParams.delete("appsecret_proof");

  try {
    const response = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(META_REQUEST_TIMEOUT_MS),
      redirect: "error",
    });
    const text = await response.text();
    let data: unknown;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      return {
        success: false,
        data: null,
        error: "Meta returned an invalid response.",
        errorCode: "PROVIDER_ERROR",
      };
    }

    const graphError = isGraphObject(data) ? data.error : null;
    if (!response.ok || graphError) {
      const failure = classifyMetaApiError(response.status, graphError);
      const retryAfter = retryAfterSeconds(response.headers.get("retry-after"));
      return {
        success: false,
        data: null,
        ...failure,
        ...(retryAfter !== undefined ? { retryAfterSeconds: retryAfter } : {}),
      };
    }
    return { success: true, data };
  } catch (error) {
    const timedOut = error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError");
    return {
      success: false,
      data: null,
      error: timedOut
        ? "Meta request timed out. Try again."
        : "Could not reach Meta. Try again.",
      errorCode: timedOut ? "TIMEOUT" : "TEMPORARY",
    };
  }
}

async function fetchMetaRaw(
  path: string,
  accessToken: string,
  params: Record<string, string> = {},
): Promise<MetaFetchResult> {
  const url = new URL(getMetaApiUrl(path));
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return requestMetaUrl(url, accessToken);
}

async function fetchMetaJson<T>(
  path: string,
  accessToken: string,
  params: Record<string, string> = {},
): Promise<T> {
  const result = await fetchMetaRaw(path, accessToken, params);
  if (!result.success) throw new Error(result.error ?? "Meta request failed.");
  return result.data as T;
}

async function fetchMetaPaginated(
  path: string,
  accessToken: string,
  fields: string,
  params: Record<string, string> = {},
): Promise<MetaFetchResult> {
  const items: unknown[] = [];
  let nextUrl: string | null = getMetaApiUrl(path);
  const visited = new Set<string>();

  try {
    while (nextUrl) {
      const url: URL = new URL(nextUrl);
      if (url.protocol !== "https:" || url.hostname !== "graph.facebook.com") {
        throw new Error("Meta returned an invalid pagination URL.");
      }
      if (!url.pathname.startsWith(`/${envConfig.META_API_VERSION}/`)) {
        throw new Error("Meta returned a pagination URL for an unexpected API version.");
      }
      if (visited.has(url.toString())) {
        throw new Error("Meta returned a repeated pagination URL.");
      }
      visited.add(url.toString());
      if (visited.size === 1) {
        url.searchParams.set("fields", fields);
        url.searchParams.set("limit", "100");
        for (const [key, value] of Object.entries(params)) {
          url.searchParams.set(key, value);
        }
      }
      const page = await requestMetaUrl(url, accessToken);
      if (!page.success) {
        return {
          ...page,
          data: items,
        };
      }
      const response = page.data as {
        data?: unknown[];
        paging?: { next?: string };
      };
      items.push(...(response.data ?? []));
      nextUrl = response.paging?.next ?? null;
    }
    return { success: true, data: items };
  } catch {
    return {
      success: false,
      data: items,
      error: "Meta pagination could not be completed.",
      errorCode: "PROVIDER_ERROR",
    };
  }
}

function insightValue(result: MetaFetchResult | undefined, names: string[]) {
  return result?.success ? insightTotal(result.data, names) : null;
}

function insightSeries(result: MetaFetchResult | undefined, names: string[]) {
  return result?.success ? parseInsightSeries(result.data, names) : new Map<string, number>();
}

function sumInsightSeries(result: MetaFetchResult | undefined, names: string[]) {
  const values = [...insightSeries(result, names).values()];
  return values.length ? values.reduce((sum, value) => sum + value, 0) : null;
}

function breakdownRows(result: MetaFetchResult | undefined) {
  return result?.success ? parseBreakdownRows(result.data) : [];
}

function recordArray(value: unknown): GraphObject[] {
  return Array.isArray(value) ? value.filter(isGraphObject) : [];
}

function profileObject(result: MetaFetchResult | undefined): GraphObject | null {
  return result?.success && isGraphObject(result.data) ? result.data : null;
}

function totalFromSummary(value: unknown): number | null {
  if (!isGraphObject(value) || !isGraphObject(value.summary)) return null;
  return numberOrNull(value.summary.total_count);
}

function mergeInsightSeries(
  groups: Record<string, MetaFetchResult | undefined>,
  metricNames: Record<string, string[]>,
) {
  const byDate = new Map<string, GraphObject>();
  for (const [field, names] of Object.entries(metricNames)) {
    for (const [date, value] of insightSeries(groups[field], names)) {
      const row = byDate.get(date) ?? { date };
      row[field] = value;
      byDate.set(date, row);
    }
  }
  return [...byDate.values()].sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

function safeMediaPost(item: GraphObject, metrics: GraphObject = {}): GraphObject {
  const image = recordArray(item.images)[0];
  const videoThumbnail = isGraphObject(item.thumbnails)
    ? recordArray(item.thumbnails.data)[0]
    : undefined;
  return {
    id: typeof item.id === "string" ? item.id : null,
    caption: typeof item.caption === "string"
      ? item.caption
      : typeof item.message === "string"
        ? item.message
        : typeof item.title === "string"
          ? item.title
          : typeof item.description === "string"
            ? item.description
            : typeof item.story === "string" ? item.story : null,
    mediaType: item.media_type ?? item.media_product_type ?? item.type ?? null,
    mediaUrl: item.media_url ?? item.source ?? (typeof image?.source === "string" ? image.source : null),
    thumbnailUrl: item.thumbnail_url ?? item.full_picture ??
      (typeof image?.source === "string" ? image.source : null) ??
      (typeof videoThumbnail?.uri === "string" ? videoThumbnail.uri : null),
    permalink: item.permalink ?? item.permalink_url ?? null,
    publishedAt: item.timestamp ?? item.created_time ?? null,
    likes: numberOrNull(item.like_count) ?? totalFromSummary(item.likes),
    comments: numberOrNull(item.comments_count) ?? totalFromSummary(item.comments),
    shares: numberOrNull(isGraphObject(item.shares) ? item.shares.count : null),
    reactions: totalFromSummary(item.reactions),
    ...metrics,
  };
}

function endpointAvailability(results: Record<string, MetaFetchResult>) {
  return Object.fromEntries(
    Object.entries(results).map(([key, result]) => [
      key,
      {
        available: result.success,
        ...(result.error ? { error: result.error } : {}),
        ...(result.errorCode ? { errorCode: result.errorCode } : {}),
        ...(result.retryAfterSeconds !== undefined
          ? { retryAfterSeconds: result.retryAfterSeconds }
          : {}),
      },
    ]),
  );
}

async function fetchInBatches<T>(
  items: T[],
  callback: (item: T) => Promise<unknown>,
) {
  const results: unknown[] = [];
  for (let index = 0; index < items.length; index += 5) {
    results.push(...await Promise.all(items.slice(index, index + 5).map(callback)));
  }
  return results;
}

export async function fetchAllInstagramData(
  instagramId: string,
  accessToken: string,
  since: string,
  until: string,
) {
  const requests: Array<[string, string, Record<string, string>]> = [
    ["profile", `/${instagramId}`, {
      fields: "id,username,name,biography,website,profile_picture_url,followers_count,follows_count,media_count",
    }],
    ...buildInstagramInsightRequests(instagramId, since, until),
  ];
  const resultEntries = await Promise.all(requests.map(async ([key, path, params]) => [
    key,
    await fetchMetaRaw(path, accessToken, params),
  ] as const));
  const results = Object.fromEntries(resultEntries) as Record<string, MetaFetchResult>;

  const media = await fetchMetaPaginated(
    `/${instagramId}/media`,
    accessToken,
    "id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,username,like_count,comments_count",
  );
  results.media = media;
  const mediaItems = filterItemsByDateRange(
    recordArray(media.data),
    since,
    until,
  );
  const mediaInsights = await fetchInBatches(mediaItems, async (item) => {
    const id = typeof item.id === "string" ? item.id : "";
    const [mainInsights, viewsInsights, comments] = await Promise.all([
      fetchMetaRaw(`/${id}/insights`, accessToken, {
        metric: "reach,saved,shares,total_interactions",
      }),
      fetchMetaRaw(`/${id}/insights`, accessToken, {
        metric: "views",
      }),
      fetchMetaPaginated(
        `/${id}/comments`,
        accessToken,
        "id,text,timestamp,username,like_count",
      ),
    ]);
    return safeMediaPost(item, {
      insightsAvailable: mainInsights.success && viewsInsights.success,
      insights: {
        reach: mainInsights.success ? insightTotal(mainInsights.data, ["reach"]) : null,
        saved: mainInsights.success ? insightTotal(mainInsights.data, ["saved"]) : null,
        shares: mainInsights.success ? insightTotal(mainInsights.data, ["shares"]) : null,
        total_interactions: mainInsights.success
          ? insightTotal(mainInsights.data, ["total_interactions"])
          : null,
        views: viewsInsights.success ? insightTotal(viewsInsights.data, ["views"]) : null,
      },
      commentsList: recordArray(comments.data),
      commentsAvailable: comments.success,
      rawInsights: { mainInsights, viewsInsights },
      rawComments: comments,
    });
  });
  const mediaIncomplete = mediaInsights.some((post) =>
    isGraphObject(post) && (!post.insightsAvailable || !post.commentsAvailable),
  );
  results.mediaInsights = {
    success: !mediaIncomplete,
    data: mediaInsights,
    ...(mediaIncomplete
      ? {
          error: "Some media insights or comments are unavailable.",
          errorCode: "PROVIDER_ERROR" as const,
        }
      : {}),
  };

  const profile = profileObject(results.profile);
  const trends = mergeInsightSeries(
    {
      reach: results.reachDaily,
      followers: results.followerCount,
    },
    {
      reach: ["reach"],
      followers: ["follower_count"],
    },
  );
  const latestTrend = trends.at(-1);

  const response = {
    platform: "INSTAGRAM",
    accountAvailable: true,
    profile,
    dateRange: { since, until },
    kpis: {
      followers: numberOrNull(profile?.followers_count) ?? insightValue(results.followerCount, ["follower_count"]),
      following: numberOrNull(profile?.follows_count),
      reach: insightValue(results.reachTotal, ["reach"]),
      views: insightValue(results.views, ["views"]),
      profileViews: insightValue(results.profileViews, ["profile_views"]),
      websiteClicks: insightValue(results.websiteClicks, ["website_clicks"]),
      engagement: insightValue(results.accountsEngaged, ["accounts_engaged"]),
      interactions: insightValue(results.interactions, ["total_interactions"]),
      follows: null,
      unfollows: null,
      onlineFollowers: insightValue(results.onlineFollowers, ["online_followers"]),
    },
    trends,
    latestTrend: latestTrend ?? null,
    audience: {
      ageGender: breakdownRows(results.followerAgeGender),
      countries: breakdownRows(results.followerCountry),
      cities: breakdownRows(results.followerCity),
      reachedAgeGender: breakdownRows(results.reachedAgeGender),
      engagedAgeGender: breakdownRows(results.engagedAgeGender),
    },
    posts: mediaItems.map((item, index) => {
      const enriched = mediaInsights[index];
      return isGraphObject(enriched) ? enriched : safeMediaPost(item);
    }),
    availability: endpointAvailability(results),
    raw: sanitizeMetaPayload(results, [accessToken]),
  };
  return sanitizeMetaPayload(response, [accessToken]);
}

async function fetchFacebookPostDetails(post: GraphObject, accessToken: string) {
  const postId = typeof post.id === "string" ? post.id : "";
  if (!postId) return safeMediaPost(post);
  const [detail, comments, insights] = await Promise.all([
    fetchMetaRaw(`/${postId}`, accessToken, {
      fields: "id,message,story,full_picture,permalink_url,created_time,shares,likes.summary(true),comments.summary(true),reactions.limit(0).summary(true)",
    }),
    fetchMetaPaginated(
      `/${postId}/comments`,
      accessToken,
      "id,message,from,created_time,like_count",
    ),
    fetchMetaRaw(`/${postId}/insights`, accessToken, {
      metric: "post_media_view,post_total_media_view_unique,post_engaged_users,post_clicks",
      period: "lifetime",
    }),
  ]);
  const item = profileObject(detail) ?? post;
  return {
    ...safeMediaPost(item, {
      detailsAvailable: detail.success,
      insightsAvailable: insights.success,
      insights: {
        post_media_view: insights.success ? insightTotal(insights.data, ["post_media_view"]) : null,
        post_total_media_view_unique: insights.success
          ? insightTotal(insights.data, ["post_total_media_view_unique"])
          : null,
        post_engaged_users: insights.success
          ? insightTotal(insights.data, ["post_engaged_users"])
          : null,
        post_clicks: insights.success ? insightTotal(insights.data, ["post_clicks"]) : null,
      },
    }),
    commentsList: recordArray(comments.data),
    commentsAvailable: comments.success,
    raw: { detail, comments, insights },
    reactions: totalFromSummary(item.reactions) ?? totalFromSummary(post.reactions),
  };
}

export async function fetchAllFacebookData(
  pageId: string,
  pageAccessToken: string,
  since: string,
  until: string,
) {
  const insightsPath = `/${pageId}/insights`;
  const dateParams = graphDateRangeParams(since, until);
  const requests: Array<[string, string, Record<string, string>]> = [
    ["pageProfile", `/${pageId}`, {
      fields: "id,name,about,category,description,fan_count,followers_count,picture,website,link",
    }],
    ...([
      ["pageUniqueMediaViews", "page_total_media_view_unique"],
      ["pageViews", "page_views_total"],
      ["pageEngagement", "page_post_engagements"],
      ["pageFollows", "page_follows"],
    ] as const).map(([key, metric]) => [key, insightsPath, {
      metric,
      period: "day",
      ...dateParams,
    }] as [string, string, Record<string, string>]),
    ["pageCountry", insightsPath, {
      metric: "page_follows_country",
      period: "lifetime",
    }],
    ["pageCity", insightsPath, {
      metric: "page_follows_city",
      period: "lifetime",
    }],
  ];
  const resultEntries = await Promise.all(requests.map(async ([key, path, params]) => [
    key,
    await fetchMetaRaw(path, pageAccessToken, params),
  ] as const));
  const results = Object.fromEntries(resultEntries) as Record<string, MetaFetchResult>;
  results.pageAgeGender = {
    success: false,
    data: null,
    error: "Meta deprecated Page age/gender demographics; no current documented replacement is available.",
    errorCode: "UNSUPPORTED_METRIC",
  };
  results.videoInsights = {
    success: false,
    data: null,
    error: "Video Insights requires the pages_manage_engagement permission, which this app does not request.",
    errorCode: "NOT_CONFIGURED",
  };

  const [posts, feed, photos, videos] = await Promise.all([
    fetchMetaPaginated(
      `/${pageId}/posts`,
      pageAccessToken,
      "id,message,story,full_picture,permalink_url,created_time,shares,likes.summary(true),comments.summary(true),reactions.limit(0).summary(true)",
    ),
    fetchMetaPaginated(
      `/${pageId}/feed`,
      pageAccessToken,
      "id,message,story,full_picture,permalink_url,created_time,shares,likes.summary(true),comments.summary(true),reactions.limit(0).summary(true)",
    ),
    fetchMetaPaginated(
      `/${pageId}/photos`,
      pageAccessToken,
      "id,name,link,images,created_time,likes.summary(true),comments.summary(true)",
      { type: "uploaded" },
    ),
    fetchMetaPaginated(
      `/${pageId}/videos`,
      pageAccessToken,
      "id,title,description,thumbnails,permalink_url,created_time,likes.summary(true),comments.summary(true)",
    ),
  ]);
  results.posts = posts;
  results.feed = feed;
  results.photos = photos;
  results.videos = videos;

  const allPostItems = recordArray(posts.data);
  const postItems = filterItemsByDateRange(allPostItems, since, until);
  const enrichedPosts = await fetchInBatches(postItems, (post) =>
    fetchFacebookPostDetails(post, pageAccessToken),
  );
  const postDetailsIncomplete = enrichedPosts.some((post) =>
    isGraphObject(post) && (!post.detailsAvailable || !post.commentsAvailable || !post.insightsAvailable),
  );
  results.postDetails = {
    success: !postDetailsIncomplete,
    data: enrichedPosts,
    ...(postDetailsIncomplete
      ? {
          error: "Some post details, comments, or insights are unavailable.",
          errorCode: "PROVIDER_ERROR" as const,
        }
      : {}),
  };

  const pageProfile = profileObject(results.pageProfile);
  const pageMetrics = {
    uniqueMediaViews: results.pageUniqueMediaViews,
    views: results.pageViews,
    engagement: results.pageEngagement,
    followers: results.pageFollows,
  };
  const metricNames = {
    uniqueMediaViews: ["page_total_media_view_unique"],
    views: ["page_views_total"],
    engagement: ["page_post_engagements"],
    followers: ["page_follows"],
  };
  const trends = mergeInsightSeries(pageMetrics, metricNames);
  const response = {
    platform: "FACEBOOK",
    accountAvailable: true,
    profile: pageProfile,
    dateRange: { since, until },
    kpis: {
      followers: getFacebookFollowerCount(pageProfile),
      following: null,
      reach: sumInsightSeries(results.pageUniqueMediaViews, ["page_total_media_view_unique"]),
      uniqueMediaViews: sumInsightSeries(results.pageUniqueMediaViews, ["page_total_media_view_unique"]),
      profileViews: sumInsightSeries(results.pageViews, ["page_views_total"]),
      websiteClicks: null,
      engagement: sumInsightSeries(results.pageEngagement, ["page_post_engagements"]),
      interactions: null,
      follows: null,
      unfollows: null,
      onlineFollowers: null,
    },
    trends,
    audience: {
      ageGender: [],
      countries: breakdownRows(results.pageCountry),
      cities: breakdownRows(results.pageCity),
      reachedAgeGender: [],
      engagedAgeGender: [],
    },
    posts: enrichedPosts,
    media: {
      photos: filterItemsByDateRange(recordArray(photos.data), since, until).map((item) => ({
        ...safeMediaPost(item),
        mediaType: "PHOTO",
      })),
      videos: filterItemsByDateRange(recordArray(videos.data), since, until).map((item) => ({
        ...safeMediaPost(item),
        mediaType: "VIDEO",
      })),
      feed: filterItemsByDateRange(recordArray(feed.data), since, until)
        .map((item) => safeMediaPost(item)),
    },
    availability: endpointAvailability(results),
    raw: sanitizeMetaPayload(results, [pageAccessToken]),
  };
  return sanitizeMetaPayload(response, [pageAccessToken]);
}


function getFacebookFollowerCount(profile: GraphObject | null): number | null {
  if (!profile) return null;

  return (
    numberOrNull(profile.followers_count) ??
    numberOrNull(profile.fan_count)
  );
}

export async function fetchAllMetaAnalytics(
  userId: string,
  dateRange: { since: string; until: string },
) {
  const prisma = await getPrisma();
  const accounts = await prisma.socialAccount.findMany({
    where: {
      userId,
      platform: { in: ["INSTAGRAM", "FACEBOOK"] },
      status: "CONNECTED",
    },
    include: { metaDetail: true },
  });
  const output: Record<string, unknown> = {
    instagram: {
      platform: "INSTAGRAM",
      accountAvailable: false,
      error: "No connected Instagram professional account.",
    },
    facebook: {
      platform: "FACEBOOK",
      accountAvailable: false,
      error: "No connected Facebook Page.",
    },
  };

  await Promise.all(accounts.map(async (account) => {
    const detail = account.metaDetail;
    if (account.platform === "INSTAGRAM") {
      if (!detail?.instagramAccountId || !account.accessToken) {
        output.instagram = {
          platform: "INSTAGRAM",
          accountAvailable: false,
          error: "Instagram account or User access token is missing. Reconnect Meta.",
        };
        return;
      }
      const analytics = await fetchAllInstagramData(
        detail.instagramAccountId,
        account.accessToken,
        dateRange.since,
        dateRange.until,
      );
      const profileStatus = isGraphObject(analytics.availability)
        ? analytics.availability.profile
        : null;
      output.instagram = isGraphObject(profileStatus) &&
        profileStatus.errorCode === "TOKEN_EXPIRED"
        ? {
            ...analytics,
            accountAvailable: false,
            error: "Meta access token expired or is invalid. Reconnect Meta.",
          }
        : analytics;
    } else if (account.platform === "FACEBOOK") {
      if (!detail?.pageId || !detail.pageAccessToken) {
        output.facebook = {
          platform: "FACEBOOK",
          accountAvailable: false,
          error: "Facebook Page or Page access token is missing. Reconnect Meta.",
        };
        return;
      }
      const analytics = await fetchAllFacebookData(
        detail.pageId,
        detail.pageAccessToken,
        dateRange.since,
        dateRange.until,
      );
      const profileStatus = isGraphObject(analytics.availability)
        ? analytics.availability.pageProfile
        : null;
      output.facebook = isGraphObject(profileStatus) &&
        profileStatus.errorCode === "TOKEN_EXPIRED"
        ? {
            ...analytics,
            accountAvailable: false,
            error: "Meta access token expired or is invalid. Reconnect Meta.",
          }
        : analytics;
    }
  }));

  return {
    fetchedAt: new Date().toISOString(),
    apiVersion: envConfig.META_API_VERSION,
    dateRange,
    accounts: output,
  };
}
