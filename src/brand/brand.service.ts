import { createHash, randomInt } from "node:crypto";
import bcrypt from "bcrypt";
import {
  type CampaignStatus,
  type DealParticipantRole,
  type DealStatus,
  Prisma,
  type SocialPlatform,
} from "@prisma/client";
import type { z } from "zod";
import { discoverQuerySchema } from "./brand.schema.js";
import { getPrisma } from "../utils/prisma.js";
import { uploadDataUriToCloudinary } from "../utils/cloudinary.js";
import { sendBrandTeamInviteEmail } from "../utils/mail.js";
import { envConfig } from "../utils/env.js";
import { logger } from "../utils/logger.js";
import { createAdminNotifications } from "../utils/admin-notifications.js";
import { isDisputeMessageVisibleTo } from "../disputes/dispute-message.service.js";

export function generateEmailOtp() {
  return String(randomInt(100000, 1000000));
}

export function getOtpHash(otp: string) {
  return createHash("sha256").update(otp).digest("hex");
}

export async function findBrandMemberByEmail(email: string) {
  const prisma = await getPrisma();
  return prisma.brandMember.findUnique({
    where: { email: email.toLowerCase().trim() },
    include: { brand: true },
  });
}


export async function upsertSignupOtp(data: {
  email: string;
  otpHash: string;
  otpExpiresAt: Date;
  payload: {
    role: "BRAND";
    passwordHash?: string;
    type?: string;
    companyName?: string;
    industry?: string;
  };
}) {
  const prisma = await getPrisma();
  return prisma.signupOtp.upsert({
    where: { email: data.email.toLowerCase().trim() },
    create: {
      email: data.email.toLowerCase().trim(),
      otpHash: data.otpHash,
      otpExpiresAt: data.otpExpiresAt,
      payload: data.payload,
    },
    update: {
      otpHash: data.otpHash,
      otpExpiresAt: data.otpExpiresAt,
      payload: data.payload,
    },
  });
}


export async function findSignupOtpByEmail(email: string) {
  const prisma = await getPrisma();
  return prisma.signupOtp.findUnique({
    where: { email: email.toLowerCase().trim() },
  });
}

export async function registerBrandAfterOtp(data: { email: string; otp: string }) {
  const prisma = await getPrisma();
  const normalizedEmail = data.email.toLowerCase().trim();
  const otpHash = getOtpHash(data.otp);

  return prisma.$transaction(async (tx) => {
    const pending = await tx.signupOtp.findUnique({
      where: { email: normalizedEmail },
    });
    if (!pending) throw new Error("No pending signup found. Please register again.");
    if (pending.otpExpiresAt.getTime() < Date.now()) {
      throw new Error("OTP has expired. Please request a new OTP.");
    }
    if (pending.otpHash !== otpHash) throw new Error("Invalid OTP.");

    const payload = pending.payload as {
      role?: string;
      passwordHash?: string;
      companyName?: string;
      industry?: string;
    };
    if (payload.role !== "BRAND" || !payload.passwordHash || !payload.companyName) {
      throw new Error("Invalid pending signup for brand. Missing company information.");
    }

    const existing = await tx.brandMember.findUnique({
      where: { email: normalizedEmail },
      select: { id: true },
    });
    if (existing) {
      await tx.signupOtp.delete({ where: { email: normalizedEmail } });
      throw new Error("An account with this email already exists.");
    }

    // 1. Create the Brand (Organization)
    const brand = await tx.brand.create({
      data: {
        name: payload.companyName,
        industry: payload.industry ?? null,
        verificationStatus: "UNVERIFIED",
      },
    });

    // 2. Create the BrandMember (User) as OWNER
    const member = await tx.brandMember.create({
      data: {
        email: normalizedEmail,
        passwordHash: payload.passwordHash,
        status: "ACTIVE",
        role: "OWNER",
        brandId: brand.id,
      },
      include: { brand: true },
    });

    await tx.signupOtp.delete({ where: { email: normalizedEmail } });
    return member;
  });
}


export async function updateBrandPassword(email: string, passwordHash: string) {
  const prisma = await getPrisma();
  return prisma.brandMember.update({
    where: { email: email.toLowerCase().trim() },
    data: { passwordHash },
  });
}


export async function createCampaign(
  brandId: string,
  data: {
    title: string;
    description: string;
    objective?: string | undefined;
    budgetMin?: number | undefined;
    budgetMax?: number | undefined;
    currency?: string | undefined;
    startDate?: Date | undefined;
    endDate?: Date | undefined;
  },
) {
  const prisma = await getPrisma();
  return prisma.campaign.create({
    data: {
      brandId,
      title: data.title,
      description: data.description,
      currency: data.currency ?? "INR",
      ...(data.objective !== undefined ? { objective: data.objective } : {}),
      ...(data.budgetMin !== undefined ? { budgetMin: data.budgetMin } : {}),
      ...(data.budgetMax !== undefined ? { budgetMax: data.budgetMax } : {}),
      ...(data.startDate !== undefined ? { startDate: data.startDate } : {}),
      ...(data.endDate !== undefined ? { endDate: data.endDate } : {}),
    },
  });
}


export async function listMyCampaigns(brandId: string) {
  const prisma = await getPrisma();
  return prisma.campaign.findMany({
    where: { brandId },
    orderBy: { createdAt: "desc" },
    include: {
      _count: { select: { invites: true, deals: true } },
    },
  });
}


export async function findCampaignForBrand(campaignId: string, brandId: string) {
  const prisma = await getPrisma();
  return prisma.campaign.findFirst({ where: { id: campaignId, brandId } });
}


export async function updateCampaign(
  campaignId: string,
  brandId: string,
  data: Prisma.CampaignUpdateInput,
) {
  const prisma = await getPrisma();
  const updated = await prisma.campaign.updateMany({
    where: { id: campaignId, brandId },
    data,
  });
  return updated.count > 0;
}


export async function changeCampaignStatus(
  campaignId: string,
  brandId: string,
  status: CampaignStatus,
) {
  return updateCampaign(campaignId, brandId, { status });
}


export async function inviteInfluencer(
  campaignId: string,
  brandId: string,
  data: {
    influencerUserId: string;
    message?: string | undefined;
    expiresAt?: Date | undefined;
  },
) {
  const prisma = await getPrisma();
  const campaign = await findCampaignForBrand(campaignId, brandId);
  if (!campaign) return "campaign_not_found" as const;
  if (campaign.status !== "PUBLISHED") return "campaign_not_published" as const;
  const existing = await prisma.campaignInvite.findUnique({
    where: {
      campaignId_influencerUserId: {
        campaignId,
        influencerUserId: data.influencerUserId,
      },
    },
  });
  if (existing && existing.status !== "EXPIRED" && existing.status !== "DECLINED") {
    return "invite_already_exists" as const;
  }
  return prisma.campaignInvite.upsert({
    where: {
      campaignId_influencerUserId: {
        campaignId,
        influencerUserId: data.influencerUserId,
      },
    },
    create: {
      campaignId,
      brandId,
      influencerUserId: data.influencerUserId,
      message: data.message ?? null,
      expiresAt: data.expiresAt ?? null,
      status: "SENT",
    },
    update: {
      message: data.message ?? null,
      expiresAt: data.expiresAt ?? null,
      status: "SENT",
      respondedAt: null,
    },
  });
}


export async function listCampaignInvites(campaignId: string, brandId: string) {
  const prisma = await getPrisma();
  return prisma.campaignInvite.findMany({
    where: { campaignId, brandId },
    orderBy: { sentAt: "desc" },
    include: {
      influencerUser: {
        select: {
          influencerProfile: {
            select: {
              id: true,
              displayName: true,
              username: true,
              avatarUrl: true,
              categories: true,
              avgEngagementRate: true,
              isVerified: true,
              country: true,
            },
          },
        },
      },
    },
  });
}


export async function createDealRequest(
  brandId: string,
  brandMemberId: string,
  data: {
    influencerUserId: string;
    campaignId?: string | undefined;
    campaignInviteId?: string | undefined;
    amountInr: number;
    terms?: string | undefined;
    message?: string | undefined;
  },
) {
  const prisma = await getPrisma();
  return prisma.$transaction(async (tx) => {
    const deal = await tx.deal.create({
      data: {
        brandId,
        influencerUserId: data.influencerUserId,
        campaignId: data.campaignId ?? null,
        campaignInviteId: data.campaignInviteId ?? null,
        status: "NEGOTIATING",
        agreedTerms: data.terms ? { terms: data.terms } : Prisma.JsonNull,
      },
    });

    await tx.dealMessage.create({
      data: {
        dealId: deal.id,
        senderRole: "BRAND",
        brandMemberId,
        body: data.message?.trim() || "Initial offer sent.",
        isSystem: true,
        metadata: {
          kind: "initial_offer",
          amountInr: data.amountInr,
          currency: "INR",
          terms: data.terms ?? null,
        },
      },
    });

    await tx.dealParticipant.createMany({
      data: [
        { dealId: deal.id, role: "BRAND", brandMemberId },
        { dealId: deal.id, role: "INFLUENCER", influencerUserId: data.influencerUserId },
      ],
      skipDuplicates: true,
    });

    return deal;
  });
}


export async function findBrandDeal(dealId: string, brandId: string) {
  const prisma = await getPrisma();
  return prisma.deal.findFirst({
    where: { id: dealId, brandId },
    include: {
      messages: { orderBy: { createdAt: "asc" } },
      disputes: { select: { id: true, status: true, reason: true }, take: 1 },
      influencerUser: {
        select: {
          id: true,
          email: true,
          influencerProfile: {
            select: {
              id: true,
              displayName: true,
              username: true,
              avatarUrl: true,
              categories: true,
              avgEngagementRate: true,
              isVerified: true,
              country: true,
            },
          },
        },
      },
    },
  });
}


export async function listBrandDeals(brandId: string) {
  const prisma = await getPrisma();
  return prisma.deal.findMany({
    where: { brandId },
    include: {
      messages: { orderBy: { createdAt: "asc" } },
      disputes: { select: { id: true, status: true, reason: true }, take: 1 },
      influencerUser: {
        select: {
          id: true,
          email: true,
          influencerProfile: {
            select: {
              id: true,
              displayName: true,
              username: true,
              avatarUrl: true,
              categories: true,
              isVerified: true,
            },
          },
        },
      },
    },
    orderBy: { updatedAt: "desc" },
  });
}


export async function appendDealCounter(
  dealId: string,
  byRole: DealParticipantRole,
  actorId: string,
  data: { amountInr: number; message?: string | undefined; terms?: string | undefined },
) {
  const prisma = await getPrisma();
  return prisma.$transaction(async (tx) => {
    const recentMessages = await tx.dealMessage.findMany({
      where: { dealId },
      orderBy: { createdAt: "desc" },
      select: { senderRole: true, metadata: true },
    });
    const latestOffer = recentMessages.find((message) => {
      const meta = message.metadata as { kind?: string } | null;
      return meta?.kind === "initial_offer" || meta?.kind === "counter_offer";
    });
    if (latestOffer && latestOffer.senderRole === byRole) {
      throw new Error("Wait for the other party to respond before sending another offer.");
    }
    const message = await tx.dealMessage.create({
      data: {
        dealId,
        senderRole: byRole,
        brandMemberId: byRole === "BRAND" ? actorId : null,
        influencerUserId: byRole === "INFLUENCER" ? actorId : null,
        body: data.message?.trim() || "Counter offer submitted.",
        isSystem: true,
        metadata: {
          kind: "counter_offer",
          amountInr: data.amountInr,
          currency: "INR",
          terms: data.terms ?? null,
        },
      },
    });
    await tx.deal.update({ where: { id: dealId }, data: { updatedAt: new Date() } });
    if (byRole === "BRAND") {
      await tx.influencerDealNotificationRead.deleteMany({
        where: { dealId },
      });
    } else {
      await tx.brandDealNotificationRead.deleteMany({
        where: { dealId },
      });
    }
    return message;
  });
}


export async function transitionDealStatus(
  dealId: string,
  brandId: string,
  brandMemberId: string,
  status: DealStatus,
  message: string,
) {
  const prisma = await getPrisma();
  return prisma.$transaction(async (tx) => {
    let agreedAmount = undefined;
    if (status === "AGREED") {
      const messages = await tx.dealMessage.findMany({
        where: { dealId },
        orderBy: { createdAt: "desc" },
      });
      for (const msg of messages) {
        const meta = msg.metadata as any;
        if (
          meta &&
          (meta.kind === "counter_offer" || meta.kind === "initial_offer") &&
          typeof meta.amountInr === "number"
        ) {
          agreedAmount = meta.amountInr;
          break;
        }
      }
    }

    const updated = await tx.deal.updateMany({
      where: { id: dealId, brandId },
      data: {
        status,
        ...(agreedAmount !== undefined ? { agreedAmount } : {}),
      },
    });
    if (updated.count === 0) return false;

    await tx.dealMessage.create({
      data: {
        dealId,
        senderRole: "BRAND",
        brandMemberId,
        body: message,
        isSystem: true,
        metadata: { kind: "status_change", status },
      },
    });
    return true;
  });
}


function mapPlatformFilter(raw?: string): any | undefined {
  if (!raw?.trim()) return undefined;
  const p = raw.trim().toLowerCase();
  if (p === "youtube" || p === "yt") return "YOUTUBE";
  if (p === "instagram" || p === "ig") return "INSTAGRAM";
  if (p === "facebook" || p === "fb") return "FACEBOOK";
  return undefined;
}

export type DiscoverInfluencerFilters = z.infer<typeof discoverQuerySchema>;

function normalizeDiscoverRow(item: {
  id: string;
  userId: string;
  displayName: string | null;
  username: string | null;
  avatarUrl: string | null;
  coverUrl: string | null;
  bio: string | null;
  country: string | null;
  location: string | null;
  categories: string[];
  niches: string[];
  isVerified: boolean;
  avgEngagementRate: number | null;
  profileCompletionPercent: number;
  portfolioCompletionPercent: number;
  user: {
    socialAccounts: { platform: SocialPlatform; followersCount: number | null }[];
    influencerRates?: { basePriceInr: number }[];
    portfolioItems?: { id: string; platform: string; url: string; thumbnailUrl: string | null }[];
  };
}) {
  const totalFollowers = item.user.socialAccounts.reduce(
    (sum, row) => sum + (row.followersCount ?? 0),
    0,
  );
  const rates = item.user.influencerRates ?? [];
  const minBasePriceInr = rates.length ? Math.min(...rates.map((r) => r.basePriceInr)) : null;
  const maxBasePriceInr = rates.length ? Math.max(...rates.map((r) => r.basePriceInr)) : null;
  
  const portfolio = (item.user.portfolioItems ?? []).map(p => ({
    id: p.id,
    platform: p.platform,
    url: p.url,
    thumbnailUrl: p.thumbnailUrl,
  }));

  return {
    id: item.id,
    userId: item.userId,
    displayName: item.displayName,
    username: item.username,
    avatarUrl: item.avatarUrl,
    coverUrl: item.coverUrl,
    bio: item.bio,
    country: item.country,
    location: item.location,
    categories: item.categories,
    niches: item.niches,
    isVerified: item.isVerified,
    avgEngagementRate: item.avgEngagementRate,
    profileCompletionPercent: item.profileCompletionPercent,
    portfolioCompletionPercent: item.portfolioCompletionPercent,
    socialSummary: {
      totalFollowers,
      connectedCount: item.user.socialAccounts.length,
    },
    pricingHint: {
      minBasePriceInr,
      maxBasePriceInr,
      rateCardCount: rates.length,
    },
    portfolio,
  };
}

const discoverInclude = {
  user: {
    select: {
      socialAccounts: {
        where: { status: "CONNECTED" as const },
        select: { platform: true, followersCount: true },
      },
      influencerRates: {
        select: { basePriceInr: true },
        orderBy: { basePriceInr: "asc" as const },
        take: 48,
      },
      portfolioItems: {
        take: 3,
        orderBy: { createdAt: "desc" },
        select: { id: true, platform: true, url: true, thumbnailUrl: true },
      },
    },
  },
} satisfies Prisma.InfluencerProfileInclude;

function discoverOrderBy(
  sort: z.infer<typeof discoverQuerySchema>["sort"] | "default",
): Prisma.InfluencerProfileOrderByWithRelationInput[] {
  switch (sort) {
    case "engagement_high":
      return [{ isVerified: "desc" }, { avgEngagementRate: "desc" }];
    case "newest":
      return [{ createdAt: "desc" }];
    case "recently_active":
      return [{ updatedAt: "desc" }];
    case "profile_complete":
      return [{ isVerified: "desc" }, { profileCompletionPercent: "desc" }];
    case "portfolio_rich":
      return [{ isVerified: "desc" }, { portfolioCompletionPercent: "desc" }];
    case "followers_high":
    case "price_low":
    case "price_high":
      return [{ updatedAt: "desc" }];
    case "default":
    default:
      return [{ isVerified: "desc" }, { updatedAt: "desc" }];
  }
}

export function buildDiscoverWhere(
  filters: z.infer<typeof discoverQuerySchema>,
): Prisma.InfluencerProfileWhereInput {
  const platform = mapPlatformFilter(filters.platform);
  const q = filters.q?.trim();

  const categoryTags =
    filters.categories?.length && filters.categories.length > 0
      ? filters.categories
      : filters.category?.trim()
        ? [filters.category.trim()]
        : undefined;

  const userAnd: Prisma.UserWhereInput[] = [{ status: "ACTIVE" }];

  if (platform || (filters.minFollowers != null && filters.minFollowers > 0)) {
    userAnd.push({
      socialAccounts: {
        some: {
          status: "CONNECTED",
          ...(platform ? { platform } : {}),
          ...(filters.minFollowers != null && filters.minFollowers > 0
            ? { followersCount: { gte: filters.minFollowers } }
            : {}),
        },
      },
    });
  }

  if (filters.metaMinFollowers != null && filters.metaMinFollowers > 0) {
    userAnd.push({
      socialAccounts: {
        some: {
          platform: { in: ["INSTAGRAM", "FACEBOOK"] as any },
          status: "CONNECTED",
          followersCount: { gte: filters.metaMinFollowers },
        },
      },
    });
  }

  if (filters.youtubeMinFollowers != null && filters.youtubeMinFollowers > 0) {
    userAnd.push({
      socialAccounts: {
        some: {
          platform: "YOUTUBE",
          status: "CONNECTED",
          followersCount: { gte: filters.youtubeMinFollowers },
        },
      },
    });
  }

  const rateSome: Prisma.InfluencerRateWhereInput = {};
  if (filters.minPrice != null || filters.maxPrice != null) {
    const range: Prisma.IntFilter = {};
    if (filters.minPrice != null) range.gte = filters.minPrice;
    if (filters.maxPrice != null) range.lte = filters.maxPrice;
    rateSome.basePriceInr = range;
  }
  if (filters.ratePlatform?.trim()) {
    const p = mapPlatformFilter(filters.ratePlatform);
    if (p) {
      rateSome.platforms = { has: p };
    }
  }
  if (filters.serviceType) {
    rateSome.serviceType = filters.serviceType as any;
  }
  if (filters.contentType?.trim()) {
    // Keep legacy support for discovery filtering
    rateSome.serviceType = filters.contentType.trim().toUpperCase() as any;
  }
  if (filters.maxDeliveryDays != null) {
    rateSome.deliveryDays = { lte: filters.maxDeliveryDays, not: null };
  }
  if (filters.minRevisions != null) {
    rateSome.revisionsIncluded = { gte: filters.minRevisions, not: null };
  }

  if (Object.keys(rateSome).length > 0) {
    userAnd.push({ influencerRates: { some: rateSome } });
  } else if (filters.hasRateCard === true) {
    userAnd.push({ influencerRates: { some: {} } });
  }

  if (filters.hasPortfolio === true) {
    userAnd.push({ portfolioItems: { some: {} } });
  }

  const andProfile: Prisma.InfluencerProfileWhereInput[] = [
    { isDiscoverable: true },
    { onboardingCompleted: true },
    { user: { AND: userAnd } },
  ];

  if (filters.excludeUserIds?.length) {
    andProfile.push({ userId: { notIn: filters.excludeUserIds } });
  }

  if (filters.verifiedOnly === true) {
    andProfile.push({ isVerified: true });
  }

  if (filters.maxFakeFollowerScore != null) {
    andProfile.push({
      OR: [
        { fakeFollowerScore: null },
        { fakeFollowerScore: { lte: filters.maxFakeFollowerScore } },
      ],
    });
  }

  if (categoryTags?.length) {
    andProfile.push({ categories: { hasSome: categoryTags } });
  }

  if (filters.niches?.length) {
    andProfile.push({ niches: { hasSome: filters.niches } });
  }

  if (filters.countries?.length) {
    andProfile.push({
      OR: filters.countries.map((c) => ({
        country: { contains: c.trim(), mode: "insensitive" },
      })),
    });
  }

  if (filters.languages?.length) {
    const langs = filters.languages.map((l) => l.trim()).filter(Boolean);
    if (langs.length) {
      andProfile.push({
        OR: [
          ...langs.map((lang) => ({
            primaryLanguage: { contains: lang, mode: "insensitive" as const },
          })),
          { additionalLanguages: { hasSome: langs } },
        ],
      });
    }
  }

  if (filters.minEngagement != null && filters.minEngagement > 0) {
    andProfile.push({ avgEngagementRate: { gte: filters.minEngagement } });
  }

  if (filters.maxEngagement != null) {
    andProfile.push({
      OR: [
        { avgEngagementRate: null },
        { avgEngagementRate: { lte: filters.maxEngagement } },
      ],
    });
  }

  if (filters.minProfileCompletion != null) {
    andProfile.push({ profileCompletionPercent: { gte: filters.minProfileCompletion } });
  }

  if (filters.minPortfolioCompletion != null) {
    andProfile.push({ portfolioCompletionPercent: { gte: filters.minPortfolioCompletion } });
  }

  if (filters.followerBucket?.trim()) {
    andProfile.push({
      followerBucket: { equals: filters.followerBucket.trim(), mode: "insensitive" },
    });
  }

  if (filters.onboardingCompleted === true) {
    andProfile.push({ onboardingCompleted: true });
  }

  if (filters.location?.trim()) {
    const loc = filters.location.trim();
    andProfile.push({
      OR: [
        { country: { contains: loc, mode: "insensitive" } },
        { location: { contains: loc, mode: "insensitive" } },
      ],
    });
  }

  if (q) {
    andProfile.push({
      OR: [
        { displayName: { contains: q, mode: "insensitive" } },
        { username: { contains: q.toLowerCase(), mode: "insensitive" } },
        { bio: { contains: q, mode: "insensitive" } },
        ...(/^[a-z0-9._-]+$/i.test(q) ? [{ username: { startsWith: q.toLowerCase(), mode: "insensitive" as const } }] : []),
      ],
    });
  }

  return { AND: andProfile };
}

export async function discoverInfluencers(filters: z.infer<typeof discoverQuerySchema>) {
  const prisma = await getPrisma();
  const limit = Math.min(Math.max(filters.limit ?? 30, 1), 100);
  const page = Math.max(filters.page ?? 1, 1);
  const skip = (page - 1) * limit;
  const sort = filters.sort ?? "default";
  const sortNeedsMemory = sort === "followers_high" || sort === "price_low" || sort === "price_high";

  const where = buildDiscoverWhere(filters);
  const total = await prisma.influencerProfile.count({ where });

  const widenForMaxFollowers = filters.maxFollowers != null && filters.maxFollowers > 0;
  const dbTake = sortNeedsMemory
    ? Math.min(Math.max(skip + limit * 2, 120), 800)
    : widenForMaxFollowers
      ? Math.min(limit * 4, 200)
      : limit;
  const dbSkip = sortNeedsMemory ? 0 : skip;

  const items = await prisma.influencerProfile.findMany({
    where,
    include: discoverInclude,
    take: dbTake,
    skip: dbSkip,
    orderBy: discoverOrderBy(sort),
  });

  let normalized = items.map((row) =>
    normalizeDiscoverRow({
      ...row,
      user: row.user,
    }),
  );

  const maxFollowersCap = filters.maxFollowers;
  if (maxFollowersCap != null && maxFollowersCap > 0) {
    normalized = normalized.filter(
      (n) => n.socialSummary.totalFollowers <= maxFollowersCap,
    );
  }

  if (sort === "followers_high") {
    normalized.sort(
      (a, b) => b.socialSummary.totalFollowers - a.socialSummary.totalFollowers,
    );
  } else if (sort === "price_low") {
    normalized.sort((a, b) => {
      const ai = a.pricingHint.minBasePriceInr ?? Number.POSITIVE_INFINITY;
      const bi = b.pricingHint.minBasePriceInr ?? Number.POSITIVE_INFINITY;
      if (ai !== bi) return ai - bi;
      return b.socialSummary.totalFollowers - a.socialSummary.totalFollowers;
    });
  } else if (sort === "price_high") {
    normalized.sort((a, b) => {
      const ai = a.pricingHint.maxBasePriceInr ?? -1;
      const bi = b.pricingHint.maxBasePriceInr ?? -1;
      if (ai !== bi) return bi - ai;
      return b.socialSummary.totalFollowers - a.socialSummary.totalFollowers;
    });
  }

  if (sortNeedsMemory) {
    normalized = normalized.slice(skip, skip + limit);
  } else if (widenForMaxFollowers) {
    normalized = normalized.slice(0, limit);
  }

  return {
    items: normalized,
    page,
    limit,
    meta: {
      sort,
      total,
      sortNote: sortNeedsMemory
        ? "followers/price sorts use an in-memory window; deep pagination may omit some matches."
        : undefined,
      totalNote:
        maxFollowersCap != null && maxFollowersCap > 0
          ? "Total count does not apply the maxFollowers cap (applied after fetch)."
          : sortNeedsMemory
            ? "Total reflects DB filters only; in-memory sort/window may not match deep pages."
            : undefined,
    },
  };
}

const discoverDetailInclude = {
  user: {
    select: {
      socialAccounts: {
        where: { status: "CONNECTED" as const },
        select: {
          platform: true,
          followersCount: true,
          mediaCount: true,
          lastSyncAt: true,
          metaDetail: {
            select: {
              instagramHandle: true,
              instagramName: true,
              pageName: true,
              accountType: true,
              isBusinessAccount: true,
              isCreatorAccount: true,
              latestMedia: true,
              metadata: true,
            },
          },
          youtubeDetail: {
            select: {
              channelTitle: true,
              channelCustomUrl: true,
              channelDescription: true,
              channelBannerUrl: true,
              subscriberCount: true,
              videoCount: true,
              totalViewCount: true,
              topicCategories: true,
              latestVideos: true,
              metadata: true,
            },
          },
          dailyMetrics: {
            orderBy: { date: "asc" as const },
            take: 90,
            select: {
              date: true,
              followersCount: true,
              followersGained: true,
              followersLost: true,
              views: true,
              reach: true,
              impressions: true,
              likes: true,
              comments: true,
              shares: true,
              saves: true,
              watchMinutes: true,
            },
          },
        },
      },
      influencerRates: {
        orderBy: { updatedAt: "desc" as const },
        take: 12,
        select: {
          id: true,
          platforms: true,
          serviceType: true,
          basePriceInr: true,
          deliveryDays: true,
          revisionsIncluded: true,
          serviceDescription: true,
          deliverablesSummary: true,
          customQuoteAllowed: true,
        },
      },
      portfolioItems: {
        orderBy: [{ isPinned: "desc" }, { createdAt: "desc" }],
        take: 12,
        select: {
          id: true,
          platform: true,
          url: true,
          title: true,
          description: true,
          thumbnailUrl: true,
          isPinned: true,
          publishedAt: true,
        },
      },
    },
  },
} satisfies Prisma.InfluencerProfileInclude;

type PublicTopContentItem = {
  id: string;
  format: "reel" | "carousel" | "image" | "video" | "photo_link" | null;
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
    viewsLast30Days: number | null;
    likesLast30Days: number | null;
    commentsLast30Days: number | null;
  };
};

function jsonObject(value: Prisma.JsonValue | undefined): Prisma.JsonObject | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Prisma.JsonObject
    : null;
}

function jsonString(value: Prisma.JsonValue | undefined) {
  return typeof value === "string" ? value : null;
}

function jsonNumber(value: Prisma.JsonValue | undefined) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function jsonItems(value: Prisma.JsonValue | undefined) {
  return Array.isArray(value) ? value : [];
}

function getMetaTopContent(metadata: Prisma.JsonValue | undefined) {
  const cached = jsonObject(jsonObject(metadata)?.topPerformingContent);
  const items = jsonItems(cached?.items).flatMap((value): PublicTopContentItem[] => {
    const item = jsonObject(value);
    const metrics = jsonObject(item?.metrics);
    const id = jsonString(item?.id);
    if (!item || !metrics || !id) return [];
    return [{
      id,
      format: typeof item.format === "string"
        ? item.format as PublicTopContentItem["format"]
        : null,
      title: jsonString(item.title),
      caption: jsonString(item.caption),
      thumbnailUrl: jsonString(item.thumbnailUrl),
      publishedAt: jsonString(item.publishedAt),
      url: jsonString(item.url),
      metrics: {
        reach: jsonNumber(metrics.reach),
        engagement: jsonNumber(metrics.engagement),
        likes: jsonNumber(metrics.likes),
        comments: jsonNumber(metrics.comments),
        shares: jsonNumber(metrics.shares),
        saves: jsonNumber(metrics.saves),
        viewsLast30Days: null,
        likesLast30Days: null,
        commentsLast30Days: null,
      },
    }];
  });
  return {
    items,
    refreshedAt: jsonString(cached?.refreshedAt),
  };
}

function getMetaPlatformAnalytics(metadata: Prisma.JsonValue | undefined) {
  const analytics = jsonObject(jsonObject(metadata)?.platformAnalytics);
  if (!analytics) return null;
  return {
    avgReach: jsonNumber(analytics.avgReach),
    reachLast30Days: jsonNumber(analytics.reachLast30Days),
    reachLast28Days: jsonNumber(analytics.reachLast28Days),
    viewsLast30Days: jsonNumber(analytics.viewsLast30Days),
    pageViewsLast28Days: jsonNumber(analytics.pageViewsLast28Days),
    accountsEngagedLast30Days: jsonNumber(analytics.accountsEngagedLast30Days),
    accountsEngagedLast28Days: jsonNumber(analytics.accountsEngagedLast28Days),
    reachEngagementRate: jsonNumber(analytics.reachEngagementRate),
    avgReelsReach: jsonNumber(analytics.avgReelsReach),
    avgCarouselReach: jsonNumber(analytics.avgCarouselReach),
    avgImageReach: jsonNumber(analytics.avgImageReach),
    avgVideoPostReach: jsonNumber(analytics.avgVideoPostReach),
    avgPhotoLinkPostReach: jsonNumber(analytics.avgPhotoLinkPostReach),
  };
}

function getYouTubeTopContent(metadata: Prisma.JsonValue | undefined) {
  const cached = jsonObject(jsonObject(metadata)?.topVideosLast30Days);
  const dateRange = jsonObject(cached?.dateRange);
  const items = jsonItems(cached?.items).flatMap((value): PublicTopContentItem[] => {
    const item = jsonObject(value);
    const metrics = jsonObject(item?.metrics);
    const id = jsonString(item?.id);
    if (!item || !metrics || !id) return [];
    return [{
      id,
      format: typeof item.format === "string"
        ? item.format as PublicTopContentItem["format"]
        : null,
      title: jsonString(item.title),
      caption: jsonString(item.description),
      thumbnailUrl: jsonString(item.thumbnailUrl),
      publishedAt: jsonString(item.publishedAt),
      url: jsonString(item.url),
      metrics: {
        reach: null,
        engagement: null,
        likes: null,
        comments: null,
        shares: null,
        saves: null,
        viewsLast30Days: jsonNumber(metrics.viewsLast30Days),
        likesLast30Days: jsonNumber(metrics.likesLast30Days),
        commentsLast30Days: jsonNumber(metrics.commentsLast30Days),
      },
    }];
  });
  return {
    items,
    refreshedAt: jsonString(cached?.refreshedAt),
    dateRange: {
      startDate: jsonString(dateRange?.startDate),
      endDate: jsonString(dateRange?.endDate),
    },
  };
}

export async function getDiscoverInfluencerByProfileId(profileId: string) {
  const prisma = await getPrisma();
  const item = await prisma.influencerProfile.findFirst({
    where: {
      id: profileId,
      isDiscoverable: true,
      onboardingCompleted: true,
      user: { status: "ACTIVE" },
    },
    include: discoverDetailInclude,
  });
  if (!item) return null;

  const base = normalizeDiscoverRow(item);
  const connectedSocialAccounts = item.user.socialAccounts.map((account) => ({
    platform: account.platform,
    followersCount: account.followersCount,
    mediaCount: account.mediaCount,
    lastSyncAt: account.lastSyncAt,
    metaDetail: account.metaDetail
      ? {
          instagramHandle: account.metaDetail.instagramHandle,
          instagramName: account.metaDetail.instagramName,
          pageName: account.metaDetail.pageName,
          accountType: account.metaDetail.accountType,
          isBusinessAccount: account.metaDetail.isBusinessAccount,
          isCreatorAccount: account.metaDetail.isCreatorAccount,
          latestMedia: account.metaDetail.latestMedia,
          analytics: getMetaPlatformAnalytics(account.metaDetail.metadata),
        }
      : null,
    youtubeDetail: account.youtubeDetail
      ? {
          channelTitle: account.youtubeDetail.channelTitle,
          channelCustomUrl: account.youtubeDetail.channelCustomUrl,
          channelDescription: account.youtubeDetail.channelDescription,
          channelBannerUrl: account.youtubeDetail.channelBannerUrl,
          subscriberCount: account.youtubeDetail.subscriberCount,
          videoCount: account.youtubeDetail.videoCount,
          totalViewCount: account.youtubeDetail.totalViewCount,
          topicCategories: account.youtubeDetail.topicCategories,
          latestVideos: account.youtubeDetail.latestVideos,
        }
      : null,
    dailyMetrics: account.dailyMetrics.map((m) => ({
      date: m.date,
      followersCount: m.followersCount,
      followersGained: m.followersGained,
      followersLost: m.followersLost,
      views: m.views,
      reach: m.reach,
      impressions: m.impressions,
      likes: m.likes,
      comments: m.comments,
      shares: m.shares,
      saves: m.saves,
      watchMinutes: m.watchMinutes,
    })),
  }));
  const instagramAccount = item.user.socialAccounts.find(
    (account) => account.platform === "INSTAGRAM",
  );
  const facebookAccount = item.user.socialAccounts.find(
    (account) => account.platform === "FACEBOOK",
  );
  const youtubeAccount = item.user.socialAccounts.find(
    (account) => account.platform === "YOUTUBE",
  );
  return {
    ...base,
    location: item.location,
    additionalLanguages: item.additionalLanguages,
    followerBucket: item.followerBucket,
    fakeFollowerScore: item.fakeFollowerScore,
    onboardingCompleted: item.onboardingCompleted,
    profileCompletionPercent: item.profileCompletionPercent,
    portfolioCompletionPercent: item.portfolioCompletionPercent,
    primaryLanguage: item.primaryLanguage,
    connectedSocialAccounts,
    topPerformingContent: {
      instagram: {
        connected: Boolean(instagramAccount),
        ...getMetaTopContent(instagramAccount?.metaDetail?.metadata),
      },
      facebook: {
        connected: Boolean(facebookAccount),
        ...getMetaTopContent(facebookAccount?.metaDetail?.metadata),
      },
      youtube: {
        connected: Boolean(youtubeAccount),
        ...getYouTubeTopContent(youtubeAccount?.youtubeDetail?.metadata),
      },
    },
    rates: item.user.influencerRates,
    portfolio: item.user.portfolioItems,
  };
}

export async function addToShortlist(brandId: string, influencerUserId: string) {
  const prisma = await getPrisma();
  const ok = await prisma.user.findFirst({
    where: {
      id: influencerUserId,
      status: "ACTIVE",
      influencerProfile: { isDiscoverable: true },
    },
    select: { id: true },
  });
  if (!ok) {
    throw new Error("Influencer not found or not discoverable.");
  }
  return prisma.brandShortlist.upsert({
    where: {
      brandId_influencerUserId: { brandId, influencerUserId },
    },
    create: { brandId, influencerUserId },
    update: {},
  });
}


export async function removeFromShortlist(brandId: string, influencerUserId: string) {
  const prisma = await getPrisma();
  await prisma.brandShortlist.deleteMany({ where: { brandId, influencerUserId } });
}


export async function listBrandShortlist(brandId: string) {
  const prisma = await getPrisma();
  const rows = await prisma.brandShortlist.findMany({
    where: { brandId },
    include: {
      influencerUser: {
        include: {
          influencerProfile: true,
          socialAccounts: {
            where: { status: "CONNECTED" },
            select: { platform: true, followersCount: true },
          },
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  return rows
    .map((row) => {
      const profile = row.influencerUser.influencerProfile;
      if (!profile) return null;
      return {
        shortlistId: row.id,
        addedAt: row.createdAt,
        ...normalizeDiscoverRow({
          ...profile,
          user: { socialAccounts: row.influencerUser.socialAccounts },
        }),
      };
    })
    .filter((x): x is NonNullable<typeof x> => x != null);
}


export async function updateBrandProfileRecord(
  brandId: string,
  data: {
    companyName?: string | null | undefined;
    industry?: string | null | undefined;
    website?: string | null | undefined;
    bio?: string | null | undefined;
    avatarUrl?: string | null | undefined;
  },
) {
  const prisma = await getPrisma();
  const patch: Prisma.BrandUpdateInput = {};
  if (data.companyName !== undefined) patch.name = data.companyName ?? "";
  if (data.industry !== undefined) patch.industry = data.industry;
  if (data.website !== undefined) patch.website = data.website;
  if (data.bio !== undefined) patch.bio = data.bio;
  if (data.avatarUrl !== undefined) {
    patch.avatarUrl = data.avatarUrl === "" ? null : data.avatarUrl;
  }
  return prisma.brand.update({ where: { id: brandId }, data: patch });
}


export async function getBrandPublicProfile(brandId: string) {
  const prisma = await getPrisma();
  const brand = await prisma.brand.findUnique({
    where: { id: brandId },
    select: {
      id: true,
      name: true,
      industry: true,
      website: true,
      bio: true,
      avatarUrl: true,
      verificationStatus: true,
      createdAt: true,
      updatedAt: true,
    },
  });
  return brand;
}


export async function changeBrandMemberPassword(
  brandMemberId: string,
  currentPassword: string,
  newPassword: string,
) {
  const prisma = await getPrisma();
  const member = await prisma.brandMember.findUnique({
    where: { id: brandMemberId },
    select: { passwordHash: true },
  });
  if (!member?.passwordHash) {
    throw new Error("PASSWORD_NOT_CONFIGURED");
  }
  const ok = await bcrypt.compare(currentPassword, member.passwordHash);
  if (!ok) throw new Error("INVALID_PASSWORD");
  const passwordHash = await bcrypt.hash(newPassword, 12);
  await prisma.brandMember.update({
    where: { id: brandMemberId },
    data: { passwordHash },
  });
}


export async function listBrandNotifications(brandId: string, brandMemberId: string, take = 20) {
  const prisma = await getPrisma();
  const deals = await prisma.deal.findMany({
    where: { brandId },
    orderBy: { updatedAt: "desc" },
    take,
    include: {
      messages: { orderBy: { createdAt: "desc" }, take: 1 },
      disputes: {
        orderBy: { updatedAt: "desc" },
        take: 1,
        include: { messages: { orderBy: { createdAt: "desc" }, take: 1 } },
      },
      notificationReads: { where: { brandMemberId } },
    },
  });
  const notifications = deals.flatMap((deal) => {
    const dealMessage = deal.messages[0];
    const disputeMessage = deal.disputes[0]?.messages[0];
    const disputeMessageIsLatest =
      !!disputeMessage &&
      (!dealMessage || disputeMessage.createdAt > dealMessage.createdAt);
    if (
      disputeMessageIsLatest &&
      !isDisputeMessageVisibleTo(disputeMessage.metadata, "BRAND")
    ) {
      return [];
    }

    const meta = dealMessage?.metadata as { kind?: string } | null;
    return [{
      id: deal.id,
      title: meta?.kind === "counter_offer"
        ? "New counter offer"
        : `Deal ${deal.status.toLowerCase().replace(/_/g, " ")}`,
      message: disputeMessageIsLatest
        ? disputeMessage.body
        : dealMessage?.body ?? "Deal updated.",
      createdAt: disputeMessageIsLatest
        ? disputeMessage.createdAt
        : deal.updatedAt,
      read: deal.notificationReads.length > 0,
      href: `/brand/deals/${deal.id}`,
      type: disputeMessageIsLatest ? "DISPUTE" : meta?.kind === "counter_offer" ? "COUNTER_OFFER" : "DEAL",
    }];
  });
  const unreadCount = notifications.filter((n) => !n.read).length;
  return { notifications, unreadCount };
}


export async function markBrandDealNotificationRead(brandId: string, brandMemberId: string, dealId: string) {
  const prisma = await getPrisma();
  const deal = await prisma.deal.findFirst({
    where: { id: dealId, brandId },
    select: { id: true },
  });
  if (!deal) return false;
  await prisma.brandDealNotificationRead.upsert({
    where: {
      brandMemberId_dealId: { brandMemberId, dealId },
    },
    create: { brandMemberId, dealId },
    update: { readAt: new Date() },
  });
  return true;
}


export async function markAllBrandDealNotificationsRead(brandId: string, brandMemberId: string) {
  const prisma = await getPrisma();
  const deals = await prisma.deal.findMany({
    where: { brandId },
    select: { id: true },
  });
  if (deals.length === 0) return;
  await prisma.$transaction(
    deals.map((d) =>
      prisma.brandDealNotificationRead.upsert({
        where: { brandMemberId_dealId: { brandMemberId, dealId: d.id } },
        create: { brandMemberId, dealId: d.id },
        update: { readAt: new Date() },
      }),
    ),
  );
}


export async function transitionBrandDealIfStatus(
  dealId: string,
  brandId: string,
  brandMemberId: string,
  allowedFrom: DealStatus[],
  nextStatus: DealStatus,
  message: string,
) {
  const prisma = await getPrisma();
  return prisma.$transaction(async (tx) => {
    const deal = await tx.deal.findFirst({
      where: { id: dealId, brandId },
      select: { id: true, status: true },
    });
    if (!deal) return "not_found" as const;
    if (!allowedFrom.includes(deal.status)) return "invalid_state" as const;

    let agreedAmount: number | undefined;
    if (nextStatus === "AGREED") {
      const messages = await tx.dealMessage.findMany({
        where: { dealId },
        orderBy: { createdAt: "desc" },
      });
      for (const msg of messages) {
        const meta = msg.metadata as Record<string, unknown> | null;
        if (
          meta &&
          (meta.kind === "counter_offer" || meta.kind === "initial_offer") &&
          typeof meta.amountInr === "number"
        ) {
          agreedAmount = meta.amountInr;
          break;
        }
      }
    }

    await tx.deal.update({
      where: { id: dealId },
      data: {
        status: nextStatus,
        ...(agreedAmount !== undefined ? { agreedAmount } : {}),
      },
    });

    if (nextStatus === "COMPLETED") {
      const fullDeal = await tx.deal.findUnique({
        where: { id: dealId },
        select: { agreedAmount: true, platformFeePercent: true, influencerUserId: true },
      });

      if (fullDeal?.agreedAmount) {
        const grossAmount = fullDeal.agreedAmount;
        const platformFeeAmount = Math.round((grossAmount * fullDeal.platformFeePercent) / 100);
        const netInfluencerAmount = grossAmount - platformFeeAmount;

        await tx.dealPayout.upsert({
          where: { dealId },
          create: {
            dealId,
            influencerUserId: fullDeal.influencerUserId,
            grossAmount,
            platformFeeAmount,
            netInfluencerAmount,
            status: "RELEASED",
            releasedAt: new Date(),
          },
          update: {
            status: "RELEASED",
            releasedAt: new Date(),
          },
        });
      }
    }

    await tx.dealMessage.create({
      data: {
        dealId: deal.id,
        senderRole: "BRAND",
        brandMemberId,
        body: message,
        isSystem: true,
        metadata: { kind: "status_change", status: nextStatus },
      },
    });
    return "ok" as const;
  });
}


export async function listNegotiationRounds(dealId: string, brandId: string) {
  const deal = await findBrandDeal(dealId, brandId);
  if (!deal) return null;
  return deal.messages.filter((m) => {
    const meta = m.metadata as { kind?: string } | null;
    return meta?.kind === "initial_offer" || meta?.kind === "counter_offer";
  });
}


export async function listDealMessagesBrand(dealId: string, brandId: string) {
  const prisma = await getPrisma();
  const deal = await prisma.deal.findFirst({
    where: { id: dealId, brandId },
    select: { id: true },
  });
  if (!deal) return null;
  return prisma.dealMessage.findMany({
    where: { dealId },
    orderBy: { createdAt: "asc" },
  });
}


export async function postBrandDealChatMessage(
  dealId: string,
  brandId: string,
  brandMemberId: string,
  body: string,
) {
  const prisma = await getPrisma();
  const deal = await prisma.deal.findFirst({
    where: { id: dealId, brandId },
    select: { id: true, status: true },
  });
  if (!deal) return null;
  if (deal.status === "CANCELLED" || deal.status === "COMPLETED") {
    return "closed" as const;
  }
  return prisma.dealMessage.create({
    data: {
      dealId,
      senderRole: "BRAND",
      brandMemberId,
      body,
      isSystem: false,
    },
  });
}




export async function createBrandDispute(
  dealId: string,
  brandId: string,
  brandMemberId: string,
  data: { reason: string; evidence?: unknown },
) {
  const prisma = await getPrisma();
  const deal = await prisma.deal.findFirst({
    where: { id: dealId, brandId },
    select: { id: true, status: true },
  });
  if (!deal) return "deal_not_found" as const;
  if (deal.status !== "IN_PROGRESS" && deal.status !== "AGREED") {
    return "invalid_state" as const;
  }

  const existing = await prisma.dealDispute.findFirst({
    where: { dealId, status: { in: ["OPEN", "UNDER_REVIEW"] } },
  });
  if (existing) return "dispute_exists" as const;

  return prisma.$transaction(async (tx) => {
    const dispute = await tx.dealDispute.create({
      data: {
        dealId,
        brandId,
        raisedByRole: "BRAND",
        reason: data.reason.trim(),
        ...(data.evidence !== undefined ? { evidence: data.evidence as Prisma.InputJsonValue } : {}),
        status: "OPEN",
      },
    });
    await tx.deal.update({ where: { id: dealId }, data: { status: "DISPUTED" } });
    await tx.dealMessage.create({
      data: {
        dealId,
        senderRole: "BRAND",
        brandMemberId,
        body: `Brand opened a dispute: ${data.reason.substring(0, 200)}`,
        isSystem: true,
        metadata: { kind: "dispute_opened", disputeId: dispute.id },
      },
    });
    await createAdminNotifications(tx, {
      type: "DISPUTE_OPENED",
      title: "New deal dispute",
      message: `A brand opened a dispute for deal ${dealId}.`,
      href: `/disputes/${dispute.id}`,
      entityType: "DISPUTE",
      entityId: dispute.id,
    });
    return dispute;
  });
}



export async function createBrandDealReview(
  brandId: string,
  brandMemberId: string,
  dealId: string,
  data: { rating: number; comment?: string | undefined },
) {
  const prisma = await getPrisma();
  const deal = await prisma.deal.findFirst({
    where: { id: dealId, brandId },
    select: { id: true, status: true, influencerUserId: true },
  });
  if (!deal) return { error: "not_found" as const };
  if (deal.status !== "COMPLETED") return { error: "not_completed" as const };
  const existing = await prisma.brandDealReview.findUnique({
    where: { dealId },
    select: { id: true },
  });
  if (existing) return { error: "exists" as const };
  const review = await prisma.brandDealReview.create({
    data: {
      dealId,
      brandId,
      brandMemberId,
      influencerUserId: deal.influencerUserId,
      rating: data.rating,
      comment: data.comment?.trim() || null,
    },
  });
  return { review };
}


export async function listBrandReviewsForInfluencerUser(influencerUserId: string) {
  const prisma = await getPrisma();
  return prisma.brandDealReview.findMany({
    where: { influencerUserId },
    orderBy: { createdAt: "desc" },
    include: {
      brand: {
        select: { id: true, name: true },
      },
    },
  });
}


export async function listInfluencerBrandReviewsForBrand(brandId: string) {
  const prisma = await getPrisma();
  return prisma.influencerBrandReview.findMany({
    where: { brandId },
    orderBy: { createdAt: "desc" },
    include: {
      influencerUser: {
        select: {
          id: true,
          email: true,
          influencerProfile: {
            select: { displayName: true, username: true, avatarUrl: true },
          },
        },
      },
      deal: { select: { id: true, status: true, agreedAmount: true, currency: true } },
    },
  });
}


export async function getCampaignCloseImpact(campaignId: string, brandId: string) {
  const prisma = await getPrisma();
  const campaign = await findCampaignForBrand(campaignId, brandId);
  if (!campaign) return null;

  const [pendingInvites, negotiatingDeals, agreedDeals, activeDeals] = await Promise.all([
    prisma.campaignInvite.count({
      where: { campaignId, status: { in: ["SENT", "VIEWED"] } },
    }),
    prisma.deal.count({
      where: { campaignId, status: "NEGOTIATING" },
    }),
    prisma.deal.count({
      where: { campaignId, status: "AGREED" },
    }),
    prisma.deal.count({
      where: { campaignId, status: "IN_PROGRESS" },
    }),
  ]);

  return { pendingInvites, negotiatingDeals, agreedDeals, activeDeals };
}


export async function closeCampaignForBrand(campaignId: string, brandId: string) {
  const prisma = await getPrisma();
  const campaign = await findCampaignForBrand(campaignId, brandId);
  if (!campaign) return false;

  await prisma.$transaction(async (tx) => {
    // 1. Close the campaign
    await tx.campaign.update({ where: { id: campaignId }, data: { status: "CLOSED" } });

    // 2. Expire all pending invites
    await tx.campaignInvite.updateMany({
      where: { campaignId, status: { in: ["SENT", "VIEWED"] } },
      data: { status: "EXPIRED" },
    });

    // 3. Cancel NEGOTIATING deals — no agreement existed, no harm done
    const negotiatingDeals = await tx.deal.findMany({
      where: { campaignId, status: "NEGOTIATING" },
      select: { id: true },
    });
    if (negotiatingDeals.length > 0) {
      const ids = negotiatingDeals.map((d) => d.id);
      await tx.deal.updateMany({ where: { id: { in: ids } }, data: { status: "CANCELLED" } });
      await tx.dealMessage.createMany({
        data: ids.map((dealId) => ({
          dealId,
          senderRole: "BRAND" as const,
          body: "This deal was automatically cancelled because the campaign has been closed.",
          isSystem: true,
          metadata: { kind: "status_change", status: "CANCELLED", reason: "campaign_closed" },
        })),
      });
    }

    // 4. Warn parties on AGREED deals — commitment was made, deal survives
    const agreedDeals = await tx.deal.findMany({
      where: { campaignId, status: "AGREED" },
      select: { id: true },
    });
    if (agreedDeals.length > 0) {
      await tx.dealMessage.createMany({
        data: agreedDeals.map((d) => ({
          dealId: d.id,
          senderRole: "BRAND" as const,
          body: "The campaign associated with this deal has been closed. This deal remains active — the agreed work should continue. If both parties wish to cancel, either can do so through the deal.",
          isSystem: true,
          metadata: { kind: "campaign_closed_notice" },
        })),
      });
    }

    // 5. Notify parties on IN_PROGRESS deals — work is ongoing, deal untouched
    const activeDeals = await tx.deal.findMany({
      where: { campaignId, status: "IN_PROGRESS" },
      select: { id: true },
    });
    if (activeDeals.length > 0) {
      await tx.dealMessage.createMany({
        data: activeDeals.map((d) => ({
          dealId: d.id,
          senderRole: "BRAND" as const,
          body: "The campaign has been closed. This deal continues until completion.",
          isSystem: true,
          metadata: { kind: "campaign_closed_notice" },
        })),
      });
    }
  });

  return true;
}


export async function upsertCampaignTargetingForBrand(
  campaignId: string,
  brandId: string,
  data: {
    platforms?: string[] | undefined;
    categories?: string[] | undefined;
    countries?: string[] | undefined;
    minFollowers?: number | null | undefined;
    maxFollowers?: number | null | undefined;
    minEngagementRate?: number | null | undefined;
  },
) {
  const prisma = await getPrisma();
  const campaign = await findCampaignForBrand(campaignId, brandId);
  if (!campaign) return null;
  return prisma.campaignTargeting.upsert({
    where: { campaignId },
    create: {
      campaignId,
      platforms: data.platforms ?? [],
      categories: data.categories ?? [],
      countries: data.countries ?? [],
      minFollowers: data.minFollowers ?? null,
      maxFollowers: data.maxFollowers ?? null,
      minEngagementRate: data.minEngagementRate ?? null,
    },
    update: {
      ...(data.platforms !== undefined ? { platforms: data.platforms } : {}),
      ...(data.categories !== undefined ? { categories: data.categories } : {}),
      ...(data.countries !== undefined ? { countries: data.countries } : {}),
      ...(data.minFollowers !== undefined ? { minFollowers: data.minFollowers } : {}),
      ...(data.maxFollowers !== undefined ? { maxFollowers: data.maxFollowers } : {}),
      ...(data.minEngagementRate !== undefined
        ? { minEngagementRate: data.minEngagementRate }
        : {}),
    },
  });
}


export async function getCampaignTargetingRow(campaignId: string) {
  const prisma = await getPrisma();
  return prisma.campaignTargeting.findUnique({ where: { campaignId } });
}

export async function getCampaignDeliverables(campaignId: string) {
  const prisma = await getPrisma();
  const campaign = await prisma.campaign.findUnique({
    where: { id: campaignId },
    select: { metadata: true },
  });
  if (!campaign?.metadata || typeof campaign.metadata !== "object" || Array.isArray(campaign.metadata)) return [];
  const metadata = campaign.metadata as { deliverables?: unknown };
  return Array.isArray(metadata.deliverables) ? metadata.deliverables : [];
}

export async function putCampaignDeliverables(
  campaignId: string,
  brandId: string,
  deliverables: Array<{
    id?: string | undefined;
    platform: string;
    contentType: string;
    quantity: number;
    description?: string | undefined;
  }>,
) {
  const prisma = await getPrisma();
  const campaign = await findCampaignForBrand(campaignId, brandId);
  if (!campaign) return null;
  const existingMetadata =
    campaign.metadata && typeof campaign.metadata === "object" && !Array.isArray(campaign.metadata)
      ? (campaign.metadata as Record<string, unknown>)
      : {};
  const normalized = deliverables.map((item, index) => ({
    id: item.id?.trim() || `deliverable-${index + 1}`,
    platform: item.platform,
    contentType: item.contentType,
    quantity: item.quantity,
    ...(item.description ? { description: item.description } : {}),
  }));
  const updated = await prisma.campaign.update({
    where: { id: campaignId },
    data: { metadata: { ...existingMetadata, deliverables: normalized } },
  });
  const metadata = updated.metadata as { deliverables?: unknown };
  return Array.isArray(metadata.deliverables) ? metadata.deliverables : [];
}



export async function createDirectOutreach(
  brandId: string,
  data: { influencerUserId: string; initialMessage: string },
) {
  const prisma = await getPrisma();
  const inf = await prisma.user.findFirst({
    where: { id: data.influencerUserId, status: "ACTIVE" },
    select: { id: true },
  });
  if (!inf) throw new Error("Influencer not found.");
  return prisma.directOutreach.create({
    data: {
      brandId,
      influencerUserId: data.influencerUserId,
      initialMessage: data.initialMessage.trim(),
    },
  });
}


export async function listDirectOutreaches(brandId: string) {
  const prisma = await getPrisma();
  return prisma.directOutreach.findMany({
    where: { brandId },
    orderBy: { createdAt: "desc" },
    include: {
      influencerUser: { select: { id: true, email: true } },
    },
  });
}


export async function getDirectOutreachForBrand(id: string, brandId: string) {
  const prisma = await getPrisma();
  return prisma.directOutreach.findFirst({
    where: { id, brandId },
    include: {
      influencerUser: { select: { id: true, email: true } },
      deals: { select: { id: true, status: true } },
    },
  });
}

/** TEAM MANAGEMENT */

export async function listBrandMembers(brandId: string) {
  const prisma = await getPrisma();
  return prisma.brandMember.findMany({
    where: { brandId },
    select: {
      id: true,
      email: true,
      role: true,
      status: true,
      createdAt: true,
    },
    orderBy: { createdAt: "asc" },
  });
}

export async function inviteBrandMember(brandId: string, data: { email: string; role: "ADMIN" | "MEMBER" }) {
  const prisma = await getPrisma();
  const email = data.email.toLowerCase().trim();
  const existing = await prisma.brandMember.findUnique({ where: { email } });
  if (existing) throw new Error("User with this email is already a member of a brand.");

  const brand = await prisma.brand.findUnique({ where: { id: brandId }, select: { name: true } });
  if (!brand) throw new Error("Brand not found.");

  const otp = generateEmailOtp();
  const otpHash = getOtpHash(otp);
  const otpExpiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24); // 24 hours

  await prisma.signupOtp.upsert({
    where: { email },
    create: { email, otpHash, otpExpiresAt, payload: { role: "BRAND", type: "BRAND_INVITE", brandId, memberRole: data.role } },
    update: { otpHash, otpExpiresAt, payload: { role: "BRAND", type: "BRAND_INVITE", brandId, memberRole: data.role } },
  });

  let inviteEmailSent = false;
  if (envConfig.SEND_OTP_EMAIL_ON_REGISTER) {
    try {
      await sendBrandTeamInviteEmail({ to: email, otp, brandName: brand.name, role: data.role });
      inviteEmailSent = true;
    } catch (error) {
      logger.error({ error, email }, "Failed to send brand team invite email.");
    }
  }

  return {
    email,
    role: data.role,
    inviteEmailSent,
    ...(envConfig.DEBUG || !envConfig.SEND_OTP_EMAIL_ON_REGISTER ? { debugOtp: otp } : {}),
  };
}

export async function acceptBrandInvite(data: { email: string; otp: string; password: string }) {
  const prisma = await getPrisma();
  const email = data.email.toLowerCase().trim();
  const otpHash = getOtpHash(data.otp);

  return prisma.$transaction(async (tx) => {
    const pending = await tx.signupOtp.findUnique({ where: { email } });
    if (!pending) throw new Error("No pending invite found for this email.");
    if (pending.otpExpiresAt.getTime() < Date.now()) throw new Error("Invite OTP has expired.");
    if (pending.otpHash !== otpHash) throw new Error("Invalid OTP.");

    const payload = pending.payload as { type?: string; brandId?: string; memberRole?: string };
    if (payload.type !== "BRAND_INVITE" || !payload.brandId || !payload.memberRole) {
      throw new Error("Invalid invite token.");
    }

    const passwordHash = await bcrypt.hash(data.password, 12);
    const member = await tx.brandMember.create({
      data: {
        brandId: payload.brandId,
        email,
        passwordHash,
        role: payload.memberRole as "ADMIN" | "MEMBER",
        status: "ACTIVE",
      },
    });

    await tx.signupOtp.delete({ where: { email } });
    return member;
  });
}

export async function removeBrandMember(brandId: string, memberId: string, actorId: string) {
  const prisma = await getPrisma();
  if (memberId === actorId) throw new Error("You cannot remove yourself.");
  
  const member = await prisma.brandMember.findFirst({ where: { id: memberId, brandId } });
  if (!member) throw new Error("Member not found in your organization.");
  if (member.role === "OWNER") throw new Error("Owners cannot be removed.");

  return prisma.brandMember.delete({ where: { id: memberId } });
}

/** VERIFICATION */

export async function submitBrandVerification(brandId: string, data: { registrationNumber: string; documents: any[] }) {
  const prisma = await getPrisma();

  // Upload documents to Cloudinary if they are Data URIs
  const uploadedDocs = await Promise.all(
    data.documents.map(async (doc: any) => {
      if (typeof doc.url === "string" && doc.url.startsWith("data:")) {
        try {
          const result = await uploadDataUriToCloudinary({
            dataUri: doc.url,
            folder: `brands/${brandId}/verification`,
            publicIdPrefix: "doc",
          });
          return {
            type: doc.type,
            url: result.secureUrl,
            name: doc.name || "Verification Document",
          };
        } catch (error) {
          console.error("Cloudinary upload failed for brand verification:", error);
          // Fallback to original or throw error based on requirements
          throw new Error("Failed to upload verification documents. Please try again.");
        }
      }
      return doc;
    }),
  );

  return prisma.$transaction(async (tx) => {
    const brand = await tx.brand.update({
      where: { id: brandId },
      data: {
        registrationNumber: data.registrationNumber,
        verificationDocs: uploadedDocs,
        verificationStatus: "PENDING_REVIEW",
      },
    });
    await createAdminNotifications(tx, {
      type: "BRAND_VERIFICATION_SUBMITTED",
      title: "Brand verification submitted",
      message: `${brand.name} submitted verification documents.`,
      href: "/verifications",
      entityType: "BRAND",
      entityId: brand.id,
    });
    return brand;
  });
}

export async function approveWork(dealId: string, brandId: string) {
  const prisma = await getPrisma();

  const deal = await prisma.deal.findUnique({
    where: { id: dealId },
    select: { status: true, brandId: true, agreedAmount: true, platformFeePercent: true, influencerUserId: true },
  });

  if (!deal) throw new Error("Deal not found");
  if (deal.brandId !== brandId) throw new Error("Not authorized");
  if (deal.status !== "WORK_SUBMITTED") throw new Error("Deal must be in WORK_SUBMITTED status");
  if (!deal.agreedAmount) throw new Error("No agreed amount on deal");

  const platformFeeAmount = Math.round((deal.agreedAmount * deal.platformFeePercent) / 100);
  const netInfluencerAmount = deal.agreedAmount - platformFeeAmount;

  const updated = await prisma.deal.update({
    where: { id: dealId },
    data: {
      status: "COMPLETED",
      payout: {
        create: {
          influencerUserId: deal.influencerUserId,
          grossAmount: deal.agreedAmount,
          platformFeeAmount,
          netInfluencerAmount,
          status: "RELEASED",
          releasedAt: new Date(),
        },
      },
      messages: {
        create: {
          senderRole: "BRAND",
          body: "Brand approved the work. Payment has been released.",
          isSystem: true,
          metadata: { kind: "work_approved" },
        },
      },
    },
    include: { payout: true, messages: { orderBy: { createdAt: "desc" }, take: 1 } },
  });

  return updated;
}

export async function requestWorkRevision(dealId: string, brandId: string, reason?: string) {
  const prisma = await getPrisma();

  const deal = await prisma.deal.findUnique({
    where: { id: dealId },
    select: { status: true, brandId: true },
  });

  if (!deal) throw new Error("Deal not found");
  if (deal.brandId !== brandId) throw new Error("Not authorized");
  if (deal.status !== "WORK_SUBMITTED") throw new Error("Deal must be in WORK_SUBMITTED status");

  const updated = await prisma.deal.update({
    where: { id: dealId },
    data: {
      status: "IN_PROGRESS",
      messages: {
        create: {
          senderRole: "BRAND",
          body: reason ? `Brand requested revision: ${reason}` : "Brand requested revision.",
          isSystem: true,
          metadata: { kind: "revision_requested" },
        },
      },
    },
  });

  return updated;
}

export async function getMatchingInfluencers(campaignId: string, brandId: string, queryParams: any = {}) {
  const prisma = await getPrisma();

  const campaign = await prisma.campaign.findUnique({
    where: { id: campaignId },
    select: { brandId: true, targeting: true },
  });

  if (!campaign) throw new Error("Campaign not found");
  if (campaign.brandId !== brandId) throw new Error("Not authorized");

  const targeting = campaign.targeting;
  const where: any = buildDiscoverWhere({
    ...queryParams,
    platform: queryParams.platform || (targeting?.platforms[0]),
    category: queryParams.category || (targeting?.categories ? { hasSome: targeting.categories } : undefined),
    countries: queryParams.countries || targeting?.countries,
    minFollowers: queryParams.minFollowers || targeting?.minFollowers,
    maxFollowers: queryParams.maxFollowers || targeting?.maxFollowers,
    minEngagement: queryParams.minEngagement || targeting?.minEngagementRate,
  });

  const page = queryParams.page || 1;
  const limit = Math.min(queryParams.limit || 20, 100);
  const skip = (page - 1) * limit;

  const [influencers, total] = await Promise.all([
    prisma.user.findMany({
      where,
      select: {
        id: true,
        influencerProfile: { select: { displayName: true, username: true, avatarUrl: true, bio: true, followerBucket: true } },
        influencerRates: { select: { basePriceInr: true }, take: 1 },
      },
      skip,
      take: limit,
    }),
    prisma.user.count({ where }),
  ]);

  return { influencers, total, page, limit };
}

