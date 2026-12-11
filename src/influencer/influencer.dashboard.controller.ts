import type { Request, Response } from "express";
import { getPrisma } from "../utils/prisma.js";
import { uploadBufferToCloudinary } from "../utils/cloudinary.js";
import * as influencerService from "./influencer.service.js";
import { z } from "zod";
import { firstRateSchema, firstPortfolioSchema } from "./onboarding.schema.js";
import * as onboardingService from "./onboarding.service.js";
import * as dealParity from "./deal-parity.service.js";
import { dealChatMessageSchema } from "./influencer.schema.js";
import { dealReviewSchema } from "../brand/brand.schema.js";
import { recomputeInfluencerMetrics } from "./metrics.service.js";
import { validateServicePlatformCompatibility } from "../utils/service-compatibility.js";
import {
  addParticipantDisputeMessage,
  listParticipantDisputeMessages,
} from "../disputes/dispute-message.service.js";
import { participantDisputeMessageSchema } from "../disputes/dispute-message.schema.js";

const baseRateSchema = z.object({
  platforms: z.array(z.enum(["INSTAGRAM", "FACEBOOK", "YOUTUBE"])).optional(),
  serviceType: z.enum([
    "SHORT_VIDEO",
    "LONG_VIDEO",
    "IMAGE_POST",
    "STORY_STATUS",
    "CAROUSEL",
    "LIVE_STREAM",
  ]).optional(),
  basePriceInr: z.number().int().positive().optional(),
  deliveryDays: z.number().int().positive().optional(),
  revisionsIncluded: z.number().int().min(0).optional(),
  serviceDescription: z.string().max(500).optional(),
  deliverablesSummary: z.string().max(500).optional(),
  customQuoteAllowed: z.boolean().optional(),
});

const updateRateSchema = baseRateSchema.refine(
  (value) =>
    Object.keys(value).length > 0 && value.basePriceInr !== undefined
      ? Number.isInteger(value.basePriceInr) && value.basePriceInr > 0
      : true,
  {
    message: "Provide at least one valid field.",
  },
);

async function refreshPortfolioCompletion(userId: string) {
  const prisma = await getPrisma();
  const count = await prisma.portfolioItem.count({ where: { userId } });
  const pct = Math.min(100, Math.round((count / 5) * 100));
  await prisma.influencerProfile.updateMany({
    where: { userId },
    data: { portfolioCompletionPercent: pct },
  });
}

const updatePortfolioSchema = firstPortfolioSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one field to update.",
  });

const updatePreferencesSchema = z.object({
  showInSearch: z.boolean().optional(),
  smsAlerts: z.boolean().optional(),
  hideBasePriceFromNonVerifiedBrands: z.boolean().optional(),
});

const discoverInfluencersQuerySchema = z.object({
  q: z.string().optional(),
  category: z.string().optional(),
  country: z.string().optional(),
  minFollowers: z.coerce.number().int().nonnegative().optional(),
  platform: z.enum(["INSTAGRAM", "FACEBOOK", "YOUTUBE"]).optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(50).default(20),
});

const updateProfileDetailsSchema = z.object({
  displayName: z.string().min(2).max(80),
  username: z
    .string()
    .min(3)
    .max(30)
    .regex(/^[a-zA-Z0-9_]+$/),
  bio: z.string().max(500).optional(),
  avatarUrl: z.string().url().optional(),
  location: z.string().max(100).optional(),
  country: z.string().max(60).optional(),
  categories: z.array(z.string().min(1).max(60)).min(1).max(10),
  niches: z.array(z.string().min(1).max(60)).max(10).optional().default([]),
  primaryLanguage: z.string().max(30).optional(),
  additionalLanguages: z
    .array(z.string().max(30))
    .max(10)
    .optional()
    .default([]),
});

const bulkRatesSchema = z.object({
  rates: z
    .array(
      z.object({
        platforms: z.array(z.string().min(1).max(30)).min(1),
        serviceType: z.string().min(1).max(60),
        basePriceInr: z.number().int().positive(),
        deliveryDays: z.number().int().positive().optional(),
        revisionsIncluded: z.number().int().min(0).optional(),
      }),
    )
    .max(200),
});

const bulkPortfolioSchema = z.object({
  portfolio: z
    .array(
      z.object({
        platform: z.string().min(1).max(30),
        url: z.string().url(),
        title: z.string().max(200).optional(),
        description: z.string().max(500).optional(),
      }),
    )
    .max(200),
});

const addRateSampleUploadSchema = z.object({
  title: z.string().trim().max(120).optional(),
  description: z.string().trim().max(500).optional(),
});

const updatePortfolioMediaUploadSchema = z.object({
  title: z.string().trim().max(200).optional(),
});


const createDisputeSchema = z.object({
  reason: z.string().trim().min(10).max(2000),
  evidence: z.record(z.string(), z.unknown()).optional(),
});

function normalizeOptionalString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function inferRateSampleMediaType(mimeType: string): "VIDEO" | "IMAGE" | "DOC" {
  if (mimeType.startsWith("image/")) return "IMAGE";
  if (mimeType.startsWith("video/")) return "VIDEO";
  return "DOC";
}

export const getDashboard = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const prisma = await getPrisma();

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      status: true,
      influencerProfile: true,
      influencerRates: {
        orderBy: { createdAt: "desc" },
      },
      portfolioItems: {
        orderBy: { createdAt: "desc" },
      },
      socialAccounts: {
        where: { status: "CONNECTED" },
        select: {
          platform: true,
          status: true,
          followersCount: true,
          mediaCount: true,
          connectedAt: true,
          lastSyncAt: true,
        },
      },
    },
  });

  if (!user || !user.influencerProfile) {
    return res.status(404).json({
      status: "error",
      message: "Influencer account not found.",
    });
  }

  const {
    influencerProfile,
    influencerRates,
    portfolioItems,
    socialAccounts,
    ...userCore
  } = user;

  const onboarding = await influencerService.getInfluencerOnboardingState(
    prisma,
    {
      id: userCore.id,
      status: userCore.status,
      influencerProfile: {
        onboardingCompleted: influencerProfile.onboardingCompleted,
        onboardingWizardStep: influencerProfile.onboardingWizardStep,
        displayName: influencerProfile.displayName,
        bio: influencerProfile.bio,
        location: influencerProfile.location,
        country: influencerProfile.country,
        categories: influencerProfile.categories,
      },
    },
  );

  const totalFollowers = socialAccounts.reduce(
    (sum, a) => sum + (a.followersCount ?? 0),
    0,
  );

  return res.status(200).json({
    status: "success",
    data: {
      user: {
        id: userCore.id,
        email: userCore.email,
        status: userCore.status,
      },
      profile: influencerProfile,
      onboarding,
      rates: influencerRates,
      portfolio: portfolioItems,
      socialAccounts,
      socialSummary: {
        totalFollowers,
        connectedCount: socialAccounts.length,
      },
    },
  });
};

export const getProfile = async (req: Request, res: Response) => {
  const username = String(req.params.username ?? "").trim();
  if (username) {
    return getPublicInfluencerProfile(req, res);
  }
  return getDashboard(req, res);
};

export const addMyRate = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const parsed = firstRateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid request payload.",
      details: parsed.error.flatten(),
    });
  }

  if (
    !validateServicePlatformCompatibility(
      parsed.data.serviceType as any,
      parsed.data.platforms as any,
    )
  ) {
    return res.status(400).json({
      status: "error",
      message:
        "The selected service type is not compatible with one or more of the selected platforms.",
    });
  }

  await onboardingService.addFirstRate(userId, parsed.data);
  const prisma = await getPrisma();
  const rates = await prisma.influencerRate.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
  });

  return res.status(201).json({
    status: "success",
    message: "Rate added.",
    data: { rates },
  });
};

export const getMyRates = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const prisma = await getPrisma();
  const rates = await prisma.influencerRate.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
  });

  return res.status(200).json({
    status: "success",
    data: { rates },
  });
};

export const getMyRateSamples = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const rateId = String(req.params.rateId ?? "").trim();
  if (!rateId) {
    return res
      .status(400)
      .json({ status: "error", message: "Rate id required." });
  }

  const prisma = await getPrisma();
  const rate = await prisma.influencerRate.findFirst({
    where: { id: rateId, userId },
    select: { id: true },
  });
  if (!rate) {
    return res
      .status(404)
      .json({ status: "error", message: "Rate not found." });
  }

  const samples = await prisma.rateCardSample.findMany({
    where: { influencerRateId: rateId },
    orderBy: { createdAt: "desc" },
  });
  return res.status(200).json({ status: "success", data: { samples } });
};

export const addMyRateSample = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const rateId = String(req.params.rateId ?? "").trim();
  if (!rateId) {
    return res
      .status(400)
      .json({ status: "error", message: "Rate id required." });
  }

  const file = (
    req as Request & { file?: { buffer: Buffer; mimetype: string } }
  ).file;
  if (!file) {
    return res.status(400).json({
      status: "error",
      message: "A media file is required in form-data key `file`.",
    });
  }

  const parsed = addRateSampleUploadSchema.safeParse({
    title: normalizeOptionalString(req.body?.title),
    description: normalizeOptionalString(req.body?.description),
  });
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid request payload.",
      details: parsed.error.flatten(),
    });
  }

  const prisma = await getPrisma();
  const rate = await prisma.influencerRate.findFirst({
    where: { id: rateId, userId },
    select: { id: true },
  });
  if (!rate) {
    return res
      .status(404)
      .json({ status: "error", message: "Rate not found." });
  }

  let mediaUrl: string;
  try {
    const uploaded = await uploadBufferToCloudinary({
      buffer: file.buffer,
      mimeType: file.mimetype,
      folder: "influencehub/rate-samples",
      publicIdPrefix: "rate_sample",
    });
    mediaUrl = uploaded.secureUrl;
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Media upload failed.";
    return res.status(502).json({ status: "error", message });
  }

  const sample = await prisma.rateCardSample.create({
    data: {
      influencerRateId: rateId,
      mediaType: inferRateSampleMediaType(file.mimetype),
      mediaUrl,
      title: parsed.data.title?.trim() || null,
      description: parsed.data.description?.trim() || null,
    },
  });

  return res.status(201).json({
    status: "success",
    message: "Rate sample added.",
    data: { sample },
  });
};

export const deleteMyRateSample = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const rateId = String(req.params.rateId ?? "").trim();
  const sampleId = String(req.params.sampleId ?? "").trim();
  if (!rateId || !sampleId) {
    return res
      .status(400)
      .json({ status: "error", message: "Rate id and sample id required." });
  }

  const prisma = await getPrisma();
  const rate = await prisma.influencerRate.findFirst({
    where: { id: rateId, userId },
    select: { id: true },
  });
  if (!rate) {
    return res
      .status(404)
      .json({ status: "error", message: "Rate not found." });
  }

  const deleted = await prisma.rateCardSample.deleteMany({
    where: { id: sampleId, influencerRateId: rateId },
  });
  if (deleted.count === 0) {
    return res
      .status(404)
      .json({ status: "error", message: "Sample not found." });
  }
  return res
    .status(200)
    .json({ status: "success", message: "Rate sample removed." });
};

export const deleteMyRate = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const rateId = String(req.params.rateId ?? "").trim();
  if (!rateId) {
    return res
      .status(400)
      .json({ status: "error", message: "Rate id required." });
  }

  const prisma = await getPrisma();
  const result = await prisma.influencerRate.deleteMany({
    where: { id: rateId, userId },
  });

  if (result.count === 0) {
    return res
      .status(404)
      .json({ status: "error", message: "Rate not found." });
  }

  const rates = await prisma.influencerRate.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
  });

  return res.status(200).json({
    status: "success",
    message: "Rate removed.",
    data: { rates },
  });
};

export const updateMyRate = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const rateId = String(req.params.rateId ?? "").trim();
  if (!rateId) {
    return res
      .status(400)
      .json({ status: "error", message: "Rate id required." });
  }

  const parsed = updateRateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid request payload.",
      details: parsed.error.flatten(),
    });
  }

  const prisma = await getPrisma();
  const updateData: any = {};
  if ((parsed.data as any).platforms !== undefined)
    updateData.platforms = (parsed.data as any).platforms;
  if ((parsed.data as any).serviceType !== undefined)
    updateData.serviceType = (parsed.data as any).serviceType;
  if (parsed.data.basePriceInr !== undefined)
    updateData.basePriceInr = parsed.data.basePriceInr;
  if (parsed.data.deliveryDays !== undefined)
    updateData.deliveryDays = parsed.data.deliveryDays;
  if (parsed.data.revisionsIncluded !== undefined)
    updateData.revisionsIncluded = parsed.data.revisionsIncluded;

  // Validation: if updating platforms or serviceType, check compatibility
  if (updateData.platforms || updateData.serviceType) {
    const existing = await prisma.influencerRate.findFirst({
      where: { id: rateId, userId },
      select: { platforms: true, serviceType: true },
    });
    if (!existing) {
      return res
        .status(404)
        .json({ status: "error", message: "Rate not found." });
    }
    const finalPlatforms = updateData.platforms ?? existing.platforms;
    const finalServiceType = updateData.serviceType ?? existing.serviceType;
    if (
      !validateServicePlatformCompatibility(
        finalServiceType as any,
        finalPlatforms as any,
      )
    ) {
      return res.status(400).json({
        status: "error",
        message:
          "The requested update results in an incompatible service-platform combination.",
      });
    }
  }

  const updated = await prisma.influencerRate.updateMany({
    where: { id: rateId, userId },
    data: updateData,
  });

  if (updated.count === 0) {
    return res
      .status(404)
      .json({ status: "error", message: "Rate not found." });
  }

  const rates = await prisma.influencerRate.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
  });

  return res.status(200).json({
    status: "success",
    message: "Rate updated.",
    data: { rates },
  });
};

export const addMyPortfolioItem = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const parsed = firstPortfolioSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid request payload.",
      details: parsed.error.flatten(),
    });
  }

  await onboardingService.addFirstPortfolioItem(userId, parsed.data);
  await refreshPortfolioCompletion(userId);
  const prisma = await getPrisma();
  const portfolio = await prisma.portfolioItem.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
  });

  return res.status(201).json({
    status: "success",
    message: "Portfolio item added.",
    data: { portfolio },
  });
};

export const getMyPortfolio = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const prisma = await getPrisma();
  const portfolio = await prisma.portfolioItem.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
  });

  return res.status(200).json({
    status: "success",
    data: { portfolio },
  });
};

export const deleteMyPortfolioItem = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const itemId = String(req.params.itemId ?? "").trim();
  if (!itemId) {
    return res
      .status(400)
      .json({ status: "error", message: "Item id required." });
  }

  const prisma = await getPrisma();
  const result = await prisma.portfolioItem.deleteMany({
    where: { id: itemId, userId },
  });

  if (result.count === 0) {
    return res
      .status(404)
      .json({ status: "error", message: "Portfolio item not found." });
  }

  await refreshPortfolioCompletion(userId);
  const portfolio = await prisma.portfolioItem.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
  });

  return res.status(200).json({
    status: "success",
    message: "Portfolio item removed.",
    data: { portfolio },
  });
};

export const updateMyPortfolioItem = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const itemId = String(req.params.itemId ?? "").trim();
  if (!itemId) {
    return res
      .status(400)
      .json({ status: "error", message: "Item id required." });
  }

  const parsed = updatePortfolioSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid request payload.",
      details: parsed.error.flatten(),
    });
  }

  const prisma = await getPrisma();
  const updateData: {
    platform?: string;
    url?: string;
    title?: string;
    description?: string;
  } = {};
  if (parsed.data.platform !== undefined)
    updateData.platform = parsed.data.platform;
  if (parsed.data.url !== undefined) updateData.url = parsed.data.url;
  if (parsed.data.title !== undefined) updateData.title = parsed.data.title;
  if (parsed.data.description !== undefined)
    updateData.description = parsed.data.description;
  const updated = await prisma.portfolioItem.updateMany({
    where: { id: itemId, userId },
    data: updateData,
  });

  if (updated.count === 0) {
    return res
      .status(404)
      .json({ status: "error", message: "Portfolio item not found." });
  }

  const portfolio = await prisma.portfolioItem.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
  });

  return res.status(200).json({
    status: "success",
    message: "Portfolio item updated.",
    data: { portfolio },
  });
};

export const attachPortfolioMediaFromUpload = async (
  req: Request,
  res: Response,
) => {
  const userId = req.auth!.userId;
  const itemId = String(req.params.itemId ?? "").trim();
  if (!itemId) {
    return res
      .status(400)
      .json({ status: "error", message: "Item id required." });
  }

  const file = (
    req as Request & { file?: { buffer: Buffer; mimetype: string } }
  ).file;
  if (!file) {
    return res.status(400).json({
      status: "error",
      message: "A media file is required in form-data key `file`.",
    });
  }

  const parsed = updatePortfolioMediaUploadSchema.safeParse({
    title: normalizeOptionalString(req.body?.title),
  });
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid request payload.",
      details: parsed.error.flatten(),
    });
  }

  let mediaUrl: string;
  let thumbnailUrl: string | null = null;
  try {
    const uploaded = await uploadBufferToCloudinary({
      buffer: file.buffer,
      mimeType: file.mimetype,
      folder: "influencehub/portfolio",
      publicIdPrefix: "portfolio_media",
    });
    mediaUrl = uploaded.secureUrl;
    if (file.mimetype.startsWith("image/")) {
      thumbnailUrl = uploaded.secureUrl;
    }
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Media upload failed.";
    return res.status(502).json({ status: "error", message });
  }

  const prisma = await getPrisma();
  const updated = await prisma.portfolioItem.updateMany({
    where: { id: itemId, userId },
    data: {
      url: mediaUrl,
      thumbnailUrl,
      ...(parsed.data.title !== undefined ? { title: parsed.data.title } : {}),
    },
  });

  if (updated.count === 0) {
    return res
      .status(404)
      .json({ status: "error", message: "Portfolio item not found." });
  }

  return res.status(200).json({
    status: "success",
    message: "Portfolio media attached.",
  });
};

export const getMyPreferences = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const prisma = await getPrisma();
  const profile = await prisma.influencerProfile.findUnique({
    where: { userId },
    select: { metadata: true },
  });

  const preferences = {
    showInSearch: true,
    smsAlerts: false,
    hideBasePriceFromNonVerifiedBrands: false,
    ...((profile?.metadata &&
    typeof profile.metadata === "object" &&
    (profile.metadata as Record<string, unknown>).preferences &&
    typeof (profile.metadata as Record<string, unknown>).preferences ===
      "object"
      ? (profile.metadata as Record<string, unknown>).preferences
      : {}) as Record<string, unknown>),
  };

  return res.status(200).json({
    status: "success",
    data: { preferences },
  });
};

export const updateMyPreferences = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const parsed = updatePreferencesSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid request payload.",
      details: parsed.error.flatten(),
    });
  }

  const prisma = await getPrisma();
  const profile = await prisma.influencerProfile.findUnique({
    where: { userId },
    select: { metadata: true },
  });

  const metadata =
    profile?.metadata && typeof profile.metadata === "object"
      ? (profile.metadata as Record<string, unknown>)
      : {};
  const existingPreferences =
    metadata.preferences && typeof metadata.preferences === "object"
      ? (metadata.preferences as Record<string, unknown>)
      : {};

  const nextPreferences = { ...existingPreferences, ...parsed.data };

  await prisma.influencerProfile.update({
    where: { userId },
    data: {
      metadata: {
        ...metadata,
        preferences: nextPreferences,
      },
    },
  });

  return res.status(200).json({
    status: "success",
    message: "Preferences updated.",
    data: { preferences: nextPreferences },
  });
};

export const getMyWalletSummary = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const prisma = await getPrisma();

  const [ratesCount, portfolioCount, socialCount, payouts] = await Promise.all([
    prisma.influencerRate.count({ where: { userId } }),
    prisma.portfolioItem.count({ where: { userId } }),
    prisma.socialAccount.count({ where: { userId, status: "CONNECTED" } }),
    prisma.dealPayout.findMany({
      where: { influencerUserId: userId },
      orderBy: { createdAt: "desc" },
      include: { deal: { select: { id: true } } },
    }),
  ]);

  const totalEarnedInr = payouts
    .filter((p) => p.status === "RELEASED")
    .reduce((sum, p) => sum + p.netInfluencerAmount, 0);

  const escrowBalanceInr = payouts
    .filter((p) => p.status === "PENDING")
    .reduce((sum, p) => sum + p.netInfluencerAmount, 0);

  // Map payouts to a ledger-like format for the frontend
  const ledgerEntries = payouts.map((p) => ({
    id: p.id,
    type: p.status === "RELEASED" ? "PAYOUT" : "ESCROW",
    description: `Payment for deal #${p.deal.id.slice(-6).toUpperCase()}`,
    amountInr: p.netInfluencerAmount,
    createdAt: p.createdAt,
  }));

  return res.status(200).json({
    status: "success",
    data: {
      summary: {
        availableBalanceInr: totalEarnedInr,
        escrowBalanceInr,
        totalEarnedInr,
      },
      ledger: ledgerEntries,
      walletEnabled: true,
      readinessSignals: {
        ratesCount,
        portfolioCount,
        connectedSocialAccounts: socialCount,
      },
    },
  });
};

export const getMyNotifications = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const { notifications, unreadCount } =
    await dealParity.listInfluencerNotifications(userId, 30);

  return res.status(200).json({
    status: "success",
    data: {
      notifications,
      unreadCount,
      notificationsEnabled: true,
    },
  });
};

export const getMyOpenOutreach = async (req: Request, res: Response) => {
  const outreaches = await dealParity.listOpenDirectOutreach(req.auth!.userId);
  return res.status(200).json({
    status: "success",
    data: { outreaches, unreadCount: outreaches.length },
  });
};

export const acceptMyOutreach = async (req: Request, res: Response) => {
  const outreachId = String(req.params.outreachId ?? "").trim();
  if (!outreachId) {
    return res.status(400).json({ status: "error", message: "outreachId required." });
  }
  const result = await dealParity.acceptDirectOutreach(
    outreachId,
    req.auth!.userId,
  );
  if (result.kind === "not_found") {
    return res.status(404).json({ status: "error", message: "Outreach not found." });
  }
  if (result.kind === "closed") {
    return res.status(409).json({ status: "error", message: "Outreach is no longer open." });
  }
  return res.status(200).json({
    status: "success",
    data: { deal: result.deal, alreadyExists: result.alreadyExists },
  });
};

export const declineMyOutreach = async (req: Request, res: Response) => {
  const outreachId = String(req.params.outreachId ?? "").trim();
  if (!outreachId) {
    return res.status(400).json({ status: "error", message: "outreachId required." });
  }
  const result = await dealParity.declineDirectOutreach(
    outreachId,
    req.auth!.userId,
  );
  if (result === "not_found") {
    return res.status(404).json({ status: "error", message: "Outreach not found." });
  }
  if (result === "already_replied") {
    return res.status(409).json({ status: "error", message: "Outreach has already been accepted." });
  }
  return res.status(200).json({ status: "success", message: "Outreach declined." });
};

export const postNotificationRead = async (req: Request, res: Response) => {
  const dealId = String(req.params.notificationId ?? "").trim();
  if (!dealId) {
    return res
      .status(400)
      .json({ status: "error", message: "notificationId required." });
  }
  const ok = await dealParity.markInfluencerDealNotificationRead(
    req.auth!.userId,
    dealId,
  );
  if (!ok) {
    return res
      .status(404)
      .json({ status: "error", message: "Notification not found." });
  }
  return res
    .status(200)
    .json({ status: "success", message: "Marked as read." });
};

export const postNotificationsReadAll = async (req: Request, res: Response) => {
  await dealParity.markAllInfluencerDealNotificationsRead(req.auth!.userId);
  return res
    .status(200)
    .json({ status: "success", message: "All marked as read." });
};

export const updateMyProfileDetails = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const parsed = updateProfileDetailsSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid request payload.",
      details: parsed.error.flatten(),
    });
  }

  try {
    await onboardingService.updateProfileBasics(userId, {
      displayName: parsed.data.displayName,
      username: parsed.data.username,
      bio: parsed.data.bio,
      avatarUrl: parsed.data.avatarUrl,
      location: parsed.data.location,
      country: parsed.data.country,
    });
    await onboardingService.updateCategories(userId, {
      categories: parsed.data.categories,
      niches: parsed.data.niches,
      primaryLanguage: parsed.data.primaryLanguage,
      additionalLanguages: parsed.data.additionalLanguages,
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to update profile details.";
    const statusCode = message.includes("already taken") ? 409 : 400;
    return res.status(statusCode).json({ status: "error", message });
  }

  const prisma = await getPrisma();
  const profile = await prisma.influencerProfile.findUnique({
    where: { userId },
  });
  return res.status(200).json({
    status: "success",
    message: "Profile details updated.",
    data: { profile },
  });
};

export const replaceMyRates = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const parsed = bulkRatesSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid request payload.",
      details: parsed.error.flatten(),
    });
  }

  const prisma = await getPrisma();
  await prisma.$transaction(async (tx) => {
    await tx.influencerRate.deleteMany({ where: { userId } });
    if (parsed.data.rates.length > 0) {
      await tx.influencerRate.createMany({
        data: parsed.data.rates.map((rate) => ({
          userId,
          platforms: rate.platforms as any,
          serviceType: rate.serviceType as any,
          basePriceInr: rate.basePriceInr,
          deliveryDays: rate.deliveryDays ?? null,
          revisionsIncluded: rate.revisionsIncluded ?? null,
        })),
      });
    }
  });

  const rates = await prisma.influencerRate.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
  });

  return res.status(200).json({
    status: "success",
    message: "Rate card updated.",
    data: { rates },
  });
};

export const replaceMyPortfolio = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const parsed = bulkPortfolioSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid request payload.",
      details: parsed.error.flatten(),
    });
  }

  const prisma = await getPrisma();
  await prisma.$transaction(
    async (tx) => {
      await tx.portfolioItem.deleteMany({
        where: { userId, source: "MANUAL" },
      });
      if (parsed.data.portfolio.length > 0) {
        await tx.portfolioItem.createMany({
          data: parsed.data.portfolio.map((item) => ({
            userId,
            source: "MANUAL",
            platform: item.platform,
            url: item.url,
            title: item.title?.trim() || null,
            description: item.description?.trim() || null,
          })),
        });
      }
    },
    {
      timeout: 15000,
    },
  );

  await refreshPortfolioCompletion(userId);
  const portfolio = await prisma.portfolioItem.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
  });

  return res.status(200).json({
    status: "success",
    message: "Portfolio updated.",
    data: { portfolio },
  });
};

export const getPublicInfluencerProfile = async (
  req: Request,
  res: Response,
) => {
  const handle = String(req.params.username ?? "")
    .trim()
    .replace(/^@/, "");
  if (!handle) {
    return res
      .status(400)
      .json({ status: "error", message: "username is required." });
  }

  const prisma = await getPrisma();
  const profile = await prisma.influencerProfile.findUnique({
    where: { username: handle.toLowerCase() },
    include: {
      user: {
        select: {
          id: true,
          status: true,
          socialAccounts: {
            where: { status: "CONNECTED" },
            select: {
              platform: true,
              followersCount: true,
              mediaCount: true,
              connectedAt: true,
              lastSyncAt: true,
            },
          },
        },
      },
    },
  });

  if (!profile || profile.user.status !== "ACTIVE" || !profile.isDiscoverable) {
    return res.status(404).json({
      status: "error",
      message: "Influencer profile not found.",
    });
  }

  const portfolio = await prisma.portfolioItem.findMany({
    where: { userId: profile.userId },
    orderBy: [{ isPinned: "desc" }, { createdAt: "desc" }],
    take: 12,
    select: {
      id: true,
      platform: true,
      url: true,
      title: true,
      description: true,
      thumbnailUrl: true,
      publishedAt: true,
    },
  });

  const rates = await prisma.influencerRate.findMany({
    where: { userId: profile.userId },
    orderBy: { basePriceInr: "asc" },
    select: {
      id: true,
      platforms: true,
      serviceType: true,
      basePriceInr: true,
      deliveryDays: true,
      revisionsIncluded: true,
    },
  });

  const totalFollowers = profile.user.socialAccounts.reduce(
    (sum, row) => sum + (row.followersCount ?? 0),
    0,
  );

  return res.status(200).json({
    status: "success",
    data: {
      profile: {
        displayName: profile.displayName,
        username: profile.username,
        bio: profile.bio,
        avatarUrl: profile.avatarUrl,
        location: profile.location,
        country: profile.country,
        categories: profile.categories,
        niches: profile.niches,
        isVerified: profile.isVerified,
        avgEngagementRate: profile.avgEngagementRate,
      },
      socialAccounts: profile.user.socialAccounts,
      socialSummary: {
        totalFollowers,
        connectedCount: profile.user.socialAccounts.length,
      },
      rates,
      portfolio,
    },
  });
};

export const discoverInfluencers = async (req: Request, res: Response) => {
  const parsed = discoverInfluencersQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid query parameters.",
      details: parsed.error.flatten(),
    });
  }

  const { q, category, country, minFollowers, platform, page, pageSize } =
    parsed.data;
  const prisma = await getPrisma();
  const skip = (page - 1) * pageSize;

  const socialAccountFilter = {
    status: "CONNECTED" as const,
    ...(platform ? { platform } : {}),
    ...(minFollowers !== undefined
      ? { followersCount: { gte: minFollowers } }
      : {}),
  };

  const where = {
    isDiscoverable: true,
    user: {
      status: "ACTIVE" as const,
      ...(platform || minFollowers !== undefined
        ? { socialAccounts: { some: socialAccountFilter } }
        : {}),
    },
    ...(q
      ? {
          OR: [
            { displayName: { contains: q, mode: "insensitive" as const } },
            {
              username: {
                contains: q.toLowerCase(),
                mode: "insensitive" as const,
              },
            },
            { bio: { contains: q, mode: "insensitive" as const } },
          ],
        }
      : {}),
    ...(category ? { categories: { has: category } } : {}),
    ...(country
      ? { country: { equals: country, mode: "insensitive" as const } }
      : {}),
  };

  const [items, total] = await Promise.all([
    prisma.influencerProfile.findMany({
      where,
      include: {
        user: {
          select: {
            socialAccounts: {
              where: socialAccountFilter,
              select: {
                platform: true,
                followersCount: true,
                mediaCount: true,
              },
            },
          },
        },
      },
      orderBy: [{ isVerified: "desc" }, { updatedAt: "desc" }],
      skip,
      take: pageSize,
    }),
    prisma.influencerProfile.count({ where }),
  ]);

  const normalized = items.map((item) => {
    const totalFollowers = item.user.socialAccounts.reduce(
      (sum, row) => sum + (row.followersCount ?? 0),
      0,
    );
    return {
      id: item.id,
      userId: item.userId,
      displayName: item.displayName,
      username: item.username,
      avatarUrl: item.avatarUrl,
      coverUrl: item.coverUrl,
      bio: item.bio,
      country: item.country,
      categories: item.categories,
      isVerified: item.isVerified,
      avgEngagementRate: item.avgEngagementRate,
      socialSummary: {
        totalFollowers,
        connectedCount: item.user.socialAccounts.length,
      },
    };
  });

  return res.status(200).json({
    status: "success",
    data: {
      items: normalized,
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize),
      },
    },
  });
};

const dealCounterSchema = z.object({
  amountInr: z.number().int().positive(),
  message: z.string().trim().max(1000).optional(),
  terms: z.string().trim().max(2000).optional(),
});

export const getIncomingDeals = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const prisma = await getPrisma();
  const deals = await prisma.deal.findMany({
    where: { influencerUserId: userId },
    include: {
      brand: { select: { id: true, name: true, avatarUrl: true } },
      messages: { orderBy: { createdAt: "asc" } },
      disputes: { select: { id: true, status: true, reason: true }, take: 1 },
    },
    orderBy: { updatedAt: "desc" },
  });
  return res.status(200).json({ status: "success", data: { deals } });
};

export const getMyDeals = async (req: Request, res: Response) => {
  return getIncomingDeals(req, res);
};

export const getDealById = async (req: Request, res: Response) => {
  const dealId = String(req.params.dealId ?? "").trim();
  if (!dealId) {
    return res
      .status(400)
      .json({ status: "error", message: "dealId required." });
  }

  const userId = req.auth!.userId;
  const deal = await dealParity.findInfluencerDealDetail(dealId, userId);

  if (!deal) {
    return res
      .status(404)
      .json({ status: "error", message: "Deal not found." });
  }
  return res.status(200).json({ status: "success", data: { deal } });
};

export const counterDeal = async (req: Request, res: Response) => {
  const dealId = String(req.params.dealId ?? "").trim();
  if (!dealId) {
    return res
      .status(400)
      .json({ status: "error", message: "dealId required." });
  }
  const parsed = dealCounterSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid payload.",
      details: parsed.error.flatten(),
    });
  }

  const userId = req.auth!.userId;
  const prisma = await getPrisma();
  const deal = await prisma.deal.findFirst({
    where: { id: dealId, influencerUserId: userId },
    select: { id: true, status: true },
  });
  if (!deal) {
    return res
      .status(404)
      .json({ status: "error", message: "Deal not found." });
  }
  if (deal.status !== "NEGOTIATING") {
    return res.status(409).json({
      status: "error",
      message: "Deal is not open for negotiation.",
    });
  }

  const recentMessages = await prisma.dealMessage.findMany({
    where: { dealId },
    orderBy: { createdAt: "desc" },
    select: { senderRole: true, metadata: true },
  });
  const latestOffer = recentMessages.find((message) => {
    const meta = message.metadata as { kind?: string } | null;
    return meta?.kind === "initial_offer" || meta?.kind === "counter_offer";
  });
  if (latestOffer?.senderRole === "INFLUENCER") {
    return res.status(409).json({
      status: "error",
      message: "Wait for the brand to respond before sending another offer.",
    });
  }

  await prisma.dealMessage.create({
    data: {
      dealId,
      senderRole: "INFLUENCER",
      influencerUserId: userId,
      body: parsed.data.message?.trim() || "Counter offer submitted.",
      isSystem: true,
      metadata: {
        kind: "counter_offer",
        amountInr: parsed.data.amountInr,
        currency: "INR",
        terms: parsed.data.terms ?? null,
      },
    },
  });
  await prisma.deal.update({
    where: { id: dealId },
    data: { updatedAt: new Date() },
  });
  await prisma.brandDealNotificationRead.deleteMany({
    where: { dealId },
  });

  return res
    .status(200)
    .json({ status: "success", message: "Counter offer added." });
};

async function influencerTransitionDealStatus(
  influencerUserId: string,
  dealId: string,
  status: "AGREED" | "CANCELLED",
  body: string,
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
      where: { id: dealId, influencerUserId },
      data: {
        status,
        ...(agreedAmount !== undefined ? { agreedAmount } : {}),
      },
    });
    if (updated.count === 0) return false;

    await tx.dealMessage.create({
      data: {
        dealId,
        senderRole: "INFLUENCER",
        influencerUserId,
        body,
        isSystem: true,
        metadata: { kind: "status_change", status },
      },
    });
    return true;
  });
}

export const acceptDeal = async (req: Request, res: Response) => {
  const dealId = String(req.params.dealId ?? "").trim();
  if (!dealId) {
    return res
      .status(400)
      .json({ status: "error", message: "dealId required." });
  }
  const result = await dealParity.transitionInfluencerDealIfStatus(
    dealId,
    req.auth!.userId,
    ["NEGOTIATING"],
    "AGREED",
    "Influencer accepted current terms.",
  );
  if (result === "not_found")
    return res
      .status(404)
      .json({ status: "error", message: "Deal not found." });
  if (result === "invalid_state")
    return res
      .status(409)
      .json({ status: "error", message: "Deal is not in negotiation." });
  return res.status(200).json({ status: "success", message: "Deal accepted." });
};

export const rejectDeal = async (req: Request, res: Response) => {
  const dealId = String(req.params.dealId ?? "").trim();
  if (!dealId) {
    return res
      .status(400)
      .json({ status: "error", message: "dealId required." });
  }
  const result = await dealParity.transitionInfluencerDealIfStatus(
    dealId,
    req.auth!.userId,
    ["NEGOTIATING"],
    "CANCELLED",
    "Influencer rejected this deal.",
  );
  if (result === "not_found")
    return res
      .status(404)
      .json({ status: "error", message: "Deal not found." });
  if (result === "invalid_state")
    return res
      .status(409)
      .json({ status: "error", message: "Deal is not in negotiation." });
  return res.status(200).json({ status: "success", message: "Deal rejected." });
};

export const withdrawDeal = async (req: Request, res: Response) => {
  const dealId = String(req.params.dealId ?? "").trim();
  if (!dealId) {
    return res
      .status(400)
      .json({ status: "error", message: "dealId required." });
  }
  const result = await dealParity.transitionInfluencerDealIfStatus(
    dealId,
    req.auth!.userId,
    ["NEGOTIATING", "AGREED"],
    "CANCELLED",
    "Influencer withdrew this deal.",
  );
  if (result === "not_found")
    return res
      .status(404)
      .json({ status: "error", message: "Deal not found." });
  if (result === "invalid_state")
    return res
      .status(409)
      .json({
        status: "error",
        message: "Deal cannot be withdrawn at this stage.",
      });
  return res
    .status(200)
    .json({ status: "success", message: "Deal withdrawn." });
};

export const getDealRounds = async (req: Request, res: Response) => {
  const dealId = String(req.params.dealId ?? "").trim();
  if (!dealId) {
    return res
      .status(400)
      .json({ status: "error", message: "dealId required." });
  }
  const rounds = await dealParity.listNegotiationRoundsInfluencer(
    dealId,
    req.auth!.userId,
  );
  if (!rounds) {
    return res
      .status(404)
      .json({ status: "error", message: "Deal not found." });
  }
  return res.status(200).json({ status: "success", data: { rounds } });
};

export const getDealMessages = async (req: Request, res: Response) => {
  const dealId = String(req.params.dealId ?? "").trim();
  if (!dealId) {
    return res
      .status(400)
      .json({ status: "error", message: "dealId required." });
  }
  const messages = await dealParity.listDealMessagesInfluencer(
    dealId,
    req.auth!.userId,
  );
  if (!messages) {
    return res
      .status(404)
      .json({ status: "error", message: "Deal not found." });
  }
  return res.status(200).json({ status: "success", data: { messages } });
};

export const postDealMessage = async (req: Request, res: Response) => {
  const dealId = String(req.params.dealId ?? "").trim();
  if (!dealId) {
    return res
      .status(400)
      .json({ status: "error", message: "dealId required." });
  }
  const parsed = dealChatMessageSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid payload.",
      details: parsed.error.flatten(),
    });
  }
  const result = await dealParity.postInfluencerDealChatMessage(
    dealId,
    req.auth!.userId,
    parsed.data.body,
  );
  if (result === null) {
    return res
      .status(404)
      .json({ status: "error", message: "Deal not found." });
  }
  if (result === "closed") {
    return res
      .status(409)
      .json({ status: "error", message: "Cannot message on a closed deal." });
  }
  return res.status(201).json({ status: "success", data: { message: result } });
};


export const markDealInProgress = async (req: Request, res: Response) => {
  const dealId = String(req.params.dealId ?? "").trim();
  if (!dealId) {
    return res
      .status(400)
      .json({ status: "error", message: "dealId required." });
  }
  const result = await dealParity.transitionInfluencerDealIfStatus(
    dealId,
    req.auth!.userId,
    ["AGREED"],
    "IN_PROGRESS",
    "Influencer marked deal as in progress.",
  );
  if (result === "not_found") {
    return res
      .status(404)
      .json({ status: "error", message: "Deal not found." });
  }
  if (result === "invalid_state") {
    return res.status(409).json({
      status: "error",
      message: "Deal must be agreed before starting work.",
    });
  }
  return res
    .status(200)
    .json({ status: "success", message: "Deal is now in progress." });
};

export const completeDeal = async (req: Request, res: Response) => {
  const dealId = String(req.params.dealId ?? "").trim();
  if (!dealId) {
    return res
      .status(400)
      .json({ status: "error", message: "dealId required." });
  }
  const result = await dealParity.transitionInfluencerDealIfStatus(
    dealId,
    req.auth!.userId,
    ["IN_PROGRESS"],
    "COMPLETED",
    "Influencer marked deal as completed.",
  );
  if (result === "not_found") {
    return res
      .status(404)
      .json({ status: "error", message: "Deal not found." });
  }
  if (result === "invalid_state") {
    return res.status(409).json({
      status: "error",
      message: "Deal must be in progress before completion.",
    });
  }
  return res
    .status(200)
    .json({ status: "success", message: "Deal marked completed." });
};

export const postDealReviewBrand = async (req: Request, res: Response) => {
  const dealId = String(req.params.dealId ?? "").trim();
  if (!dealId) {
    return res
      .status(400)
      .json({ status: "error", message: "dealId required." });
  }
  const parsed = dealReviewSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid payload.",
      details: parsed.error.flatten(),
    });
  }
  const out = await dealParity.createInfluencerBrandReview(
    req.auth!.userId,
    dealId,
    parsed.data,
  );
  if (out.error === "not_found") {
    return res
      .status(404)
      .json({ status: "error", message: "Deal not found." });
  }
  if (out.error === "not_completed") {
    return res.status(409).json({
      status: "error",
      message: "You can review the brand only after the deal is completed.",
    });
  }
  if (out.error === "exists") {
    return res.status(409).json({
      status: "error",
      message: "A review for this deal already exists.",
    });
  }
  return res
    .status(201)
    .json({ status: "success", data: { review: out.review } });
};

export const openDispute = async (req: Request, res: Response) => {
  const dealId = String(req.params.dealId ?? "").trim();
  if (!dealId)
    return res
      .status(400)
      .json({ status: "error", message: "dealId required." });
  const parsed = createDisputeSchema.safeParse(req.body);
  if (!parsed.success) {
    return res
      .status(400)
      .json({
        status: "error",
        message: "Invalid payload.",
        details: parsed.error.flatten(),
      });
  }
  const result = await dealParity.createInfluencerDispute(
    dealId,
    req.auth!.userId,
    parsed.data,
  );
  if (result === "deal_not_found")
    return res
      .status(404)
      .json({ status: "error", message: "Deal not found." });
  if (result === "invalid_state")
    return res
      .status(409)
      .json({
        status: "error",
        message: "Disputes can only be opened on agreed or in-progress deals.",
      });
  if (result === "dispute_exists")
    return res
      .status(409)
      .json({
        status: "error",
        message: "An open dispute already exists for this deal.",
      });
  return res
    .status(201)
    .json({
      status: "success",
      message: "Dispute opened.",
      data: { dispute: result },
    });
};

export const getDisputeMessages = async (req: Request, res: Response) => {
    const disputeId = String(req.params.disputeId ?? "").trim();
    if (!disputeId) {
      return res.status(400).json({ status: "error", message: "disputeId required." });
    }
    const messages = await listParticipantDisputeMessages(
      disputeId,
      "INFLUENCER",
      req.auth!.userId,
    );
    if (!messages) {
      return res.status(404).json({ status: "error", message: "Dispute not found." });
    }
    return res.status(200).json({ status: "success", data: { messages } });
};

export const postDisputeMessage = async (req: Request, res: Response) => {
    const disputeId = String(req.params.disputeId ?? "").trim();
    if (!disputeId) {
      return res.status(400).json({ status: "error", message: "disputeId required." });
    }
    const parsed = participantDisputeMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        status: "error",
        message: "Invalid payload.",
        details: parsed.error.flatten(),
      });
    }
    const result = await addParticipantDisputeMessage(
      disputeId,
      { role: "INFLUENCER", influencerUserId: req.auth!.userId },
      parsed.data,
    );
    if (!result) {
      return res.status(404).json({ status: "error", message: "Dispute not found." });
    }
    if ("error" in result) {
      return res.status(409).json({
        status: "error",
        message: "Cannot add messages to a resolved or closed dispute.",
      });
    }
    return res.status(201).json({ status: "success", data: { message: result.message } });
};

export const markWorkDone = async (req: Request, res: Response) => {
  const dealId = String(req.params.dealId ?? "").trim();
  if (!dealId) {
    return res
      .status(400)
      .json({ status: "error", message: "dealId required." });
  }
  try {
    await dealParity.markWorkDone(dealId, req.auth!.userId);
    return res
      .status(200)
      .json({ status: "success", message: "Work marked as done." });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error.";
    if (message === "Deal not found") {
      return res
        .status(404)
        .json({ status: "error", message });
    }
    return res
      .status(409)
      .json({ status: "error", message });
  }
};


export const getMyMetrics = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const prisma = await getPrisma();

  const snapshot = await prisma.influencerMetricSnapshot.findUnique({
    where: { userId },
  });

  if (!snapshot) {
    return res.status(404).json({
      status: "error",
      message:
        "No metrics snapshot found. Connect a social account and sync to generate metrics.",
    });
  }

  return res
    .status(200)
    .json({ status: "success", data: { metrics: snapshot } });
};

export const refreshMyMetrics = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  await recomputeInfluencerMetrics(userId);
  const prisma = await getPrisma();
  const snapshot = await prisma.influencerMetricSnapshot.findUnique({
    where: { userId },
  });
  return res
    .status(200)
    .json({ status: "success", data: { metrics: snapshot } });
};

export const uploadMyAvatar = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const file = (
    req as Request & { file?: { buffer: Buffer; mimetype: string } }
  ).file;
  if (!file) {
    return res
      .status(400)
      .json({
        status: "error",
        message: "A file is required in form-data key `file`.",
      });
  }
  if (!file.mimetype.startsWith("image/")) {
    return res
      .status(400)
      .json({ status: "error", message: "Only image files are allowed." });
  }
  let avatarUrl: string;
  try {
    const uploaded = await uploadBufferToCloudinary({
      buffer: file.buffer,
      mimeType: file.mimetype,
      folder: "influencehub/avatars",
      publicIdPrefix: "avatar",
    });
    avatarUrl = uploaded.secureUrl;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Upload failed.";
    return res.status(502).json({ status: "error", message });
  }
  const prisma = await getPrisma();
  await prisma.influencerProfile.updateMany({
    where: { userId },
    data: { avatarUrl },
  });
  return res.status(200).json({ status: "success", data: { avatarUrl } });
};

export const uploadMyCover = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const file = (
    req as Request & { file?: { buffer: Buffer; mimetype: string } }
  ).file;
  if (!file) {
    return res
      .status(400)
      .json({
        status: "error",
        message: "A file is required in form-data key `file`.",
      });
  }
  if (!file.mimetype.startsWith("image/")) {
    return res
      .status(400)
      .json({ status: "error", message: "Only image files are allowed." });
  }
  let coverUrl: string;
  try {
    const uploaded = await uploadBufferToCloudinary({
      buffer: file.buffer,
      mimeType: file.mimetype,
      folder: "influencehub/covers",
      publicIdPrefix: "cover",
    });
    coverUrl = uploaded.secureUrl;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Upload failed.";
    return res.status(502).json({ status: "error", message });
  }
  const prisma = await getPrisma();
  await prisma.influencerProfile.updateMany({
    where: { userId },
    data: { coverUrl },
  });
  return res.status(200).json({ status: "success", data: { coverUrl } });
};

export const getMyCampaignInvites = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const prisma = await getPrisma();
  const invites = await prisma.campaignInvite.findMany({
    where: { influencerUserId: userId },
    orderBy: { sentAt: "desc" },
    include: {
      brand: { select: { id: true, name: true, avatarUrl: true } },
      campaign: {
        include: {
          targeting: true,
        },
      },
      deals: {
        select: { id: true, status: true },
        orderBy: { createdAt: "desc" },
        take: 1,
      },
    },
  });
  return res.status(200).json({ status: "success", data: { invites } });
};

export const acceptCampaignInvite = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const inviteId = String(req.params.inviteId ?? "").trim();
  if (!inviteId)
    return res
      .status(400)
      .json({ status: "error", message: "inviteId required." });
  const prisma = await getPrisma();
  const invite = await prisma.campaignInvite.findFirst({
    where: { id: inviteId, influencerUserId: userId },
  });
  if (!invite)
    return res
      .status(404)
      .json({ status: "error", message: "Invite not found." });
  if (invite.status === "ACCEPTED")
    return res
      .status(409)
      .json({ status: "error", message: "Already accepted." });
  if (invite.status === "DECLINED")
    return res
      .status(409)
      .json({ status: "error", message: "Already declined." });

  const { invite: updatedInvite, deal } = await prisma.$transaction(
    async (tx) => {
      const updatedInvite = await tx.campaignInvite.update({
        where: { id: inviteId },
        data: { status: "ACCEPTED", respondedAt: new Date() },
      });

      // Check if a deal already exists for this invite (idempotency)
      const existingDeal = await tx.deal.findFirst({
        where: { campaignInviteId: inviteId },
      });

      if (existingDeal) {
        return { invite: updatedInvite, deal: existingDeal };
      }

      const deal = await tx.deal.create({
        data: {
          brandId: invite.brandId,
          influencerUserId: userId,
          campaignId: invite.campaignId,
          campaignInviteId: inviteId,
          status: "NEGOTIATING",
        },
      });

      await tx.dealMessage.create({
        data: {
          dealId: deal.id,
          senderRole: "INFLUENCER",
          influencerUserId: userId,
          body: "I accepted your campaign invite. Looking forward to working together!",
          isSystem: true,
          metadata: { kind: "invite_accepted" },
        },
      });

      return { invite: updatedInvite, deal };
    },
  );

  return res
    .status(200)
    .json({ status: "success", data: { invite: updatedInvite, deal } });
};

export const declineCampaignInvite = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const inviteId = String(req.params.inviteId ?? "").trim();
  if (!inviteId)
    return res
      .status(400)
      .json({ status: "error", message: "inviteId required." });
  const prisma = await getPrisma();
  const invite = await prisma.campaignInvite.findFirst({
    where: { id: inviteId, influencerUserId: userId },
  });
  if (!invite)
    return res
      .status(404)
      .json({ status: "error", message: "Invite not found." });
  if (invite.status === "ACCEPTED")
    return res
      .status(409)
      .json({ status: "error", message: "Cannot decline an accepted invite." });
  if (invite.status === "DECLINED")
    return res
      .status(409)
      .json({ status: "error", message: "Already declined." });
  const updated = await prisma.campaignInvite.update({
    where: { id: inviteId },
    data: { status: "DECLINED", respondedAt: new Date() },
  });
  return res.status(200).json({ status: "success", data: { invite: updated } });
};

export const uploadDealAttachment = async (req: Request, res: Response) => {
  const file = req.file;
  if (!file) {
    return res.status(400).json({ status: "error", message: "No file provided." });
  }

  const dealId = String(req.params.dealId);
  const userId = req.auth!.userId!;

  try {
    const prisma = await getPrisma();
    const deal = await prisma.deal.findFirst({
      where: { id: dealId, influencerUserId: userId },
      select: { id: true },
    });

    if (!deal) {
      return res.status(404).json({ status: "error", message: "Deal not found." });
    }

    const uploaded = await uploadBufferToCloudinary({
      buffer: file.buffer,
      mimeType: file.mimetype,
      folder: `influencehub/deal-attachments/${dealId}`,
      publicIdPrefix: "attachment",
    });

    return res.status(200).json({
      status: "success",
      data: {
        attachmentUrl: uploaded.secureUrl,
        attachmentMimeType: file.mimetype,
        attachmentBytes: file.size,
        fileName: file.originalname,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Upload failed.";
    return res.status(502).json({ status: "error", message });
  }
};
