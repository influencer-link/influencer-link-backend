import { z } from "zod";

export const brandRegistrationSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(100),
  companyName: z.string().trim().min(2).max(120),
  industry: z.string().trim().min(2).max(120).optional(),
});

export const brandLoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(100),
});

export const verifyOtpSchema = z.object({
  email: z.string().email(),
  otp: z.string().regex(/^\d{6}$/),
});

export const resendSchema = z.object({
  email: z.string().email(),
});

export const inviteMemberSchema = z.object({
  email: z.string().email(),
  role: z.enum(["ADMIN", "MEMBER"]),
});

export const acceptInviteSchema = z.object({
  email: z.string().email(),
  otp: z.string().regex(/^\d{6}$/),
  password: z.string().min(8).max(100),
});

export const verifyBrandSchema = z.object({
  registrationNumber: z.string().trim().min(3).max(100),
  documents: z.array(z.object({
    type: z.string(),
    url: z.string(),
  })).default([]),
});


export const createBrandSchema = z.object({
  title: z.string().trim().min(3).max(120),
  description: z.string().trim().min(10).max(2000),
  objective: z.string().trim().max(300).optional(),
  budgetMin: z.number().int().positive().optional(),
  budgetMax: z.number().int().positive().optional(),
  currency: z.string().trim().min(3).max(6).optional(),
  startDate: z.coerce.date().optional(),
  endDate: z.coerce.date().optional().refine(
    (value) => value === undefined || value >= new Date(new Date().setHours(0, 0, 0, 0)),
    { message: "Invalid date." },
  ),
});

export const updateCampaignSchema = createBrandSchema.partial().refine(
  (value) => Object.keys(value).length > 0,
  { message: "Provide at least one field to update." },
);

export const inviteInfluencerSchema = z.object({
  influencerUserId: z.string().min(1),
  message: z.string().trim().max(1000).optional(),
  expiresAt: z.coerce.date().optional(),
});

export const campaignDeliverablesSchema = z.object({
  deliverables: z.array(z.object({
    id: z.string().optional(),
    platform: z.string().trim().min(1).max(50),
    contentType: z.string().trim().min(1).max(100),
    quantity: z.coerce.number().int().positive().max(100).default(1),
    description: z.string().trim().max(500).optional(),
  })).max(50),
});

export const createDealRequestSchema = z.object({
  influencerUserId: z.string().min(1),
  campaignId: z.string().optional(),
  campaignInviteId: z.string().optional(),
  amountInr: z.number().int().positive(),
  terms: z.string().trim().max(2000).optional(),
  message: z.string().trim().max(1000).optional(),
});

export const counterOfferSchema = z.object({
  amountInr: z.number().int().positive(),
  message: z.string().trim().max(1000).optional(),
  terms: z.string().trim().max(2000).optional(),
});

const brandProfileFieldsSchema = z.object({
  companyName: z.string().trim().max(120).optional(),
  industry: z.string().trim().max(120).optional(),
  website: z.string().trim().max(200).optional(),
  bio: z.string().trim().max(500).optional(),
  avatarUrl: z
    .union([z.string().trim().url().max(2000), z.literal("")])
    .optional(),
});

export const createBrandProfileSchema = brandProfileFieldsSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one profile field.",
  });

export const updateBrandProfileSchema = brandProfileFieldsSchema.refine(
  (value) => Object.keys(value).length > 0,
  { message: "Provide at least one profile field." },
);

const csvToStrings = (val: unknown, maxItems: number): string[] | undefined => {
  if (val === undefined || val === null || val === "") return undefined;
  const parts = (Array.isArray(val) ? val : String(val).split(","))
    .flatMap((x) => String(x).split(","))
    .map((s) => s.trim())
    .filter(Boolean);
  const uniq = [...new Set(parts)];
  return uniq.length ? uniq.slice(0, maxItems) : undefined;
};

const boolQuery = z.preprocess((val) => {
  if (val === undefined || val === null || val === "") return undefined;
  const s = String(Array.isArray(val) ? val[0] : val).toLowerCase();
  if (s === "true" || s === "1") return true;
  if (s === "false" || s === "0") return false;
  return undefined;
}, z.boolean().optional());

export const discoverSortSchema = z.enum([
  "default",
  "engagement_high",
  "followers_high",
  "price_low",
  "price_high",
  "newest",
  "recently_active",
  "profile_complete",
  "portfolio_rich",
]);

export const discoverQuerySchema = z.object({
  q: z.string().optional(),
  /** Free-text location (matches country or location fields). */
  location: z.string().optional(),
  /** Comma-separated or repeated; profile.country must match one (case-insensitive). */
  countries: z.preprocess((v) => csvToStrings(v, 40), z.array(z.string()).optional()),
  platform: z.string().optional(),
  /** Legacy single category; use `categories` for multiple. */
  category: z.string().optional(),
  /** Comma-separated; profile must include at least one category. */
  categories: z.preprocess((v) => csvToStrings(v, 32), z.array(z.string()).optional()),
  /** Comma-separated; profile.niches has at least one match. */
  niches: z.preprocess((v) => csvToStrings(v, 32), z.array(z.string()).optional()),
  /** Comma-separated languages; matches primaryLanguage (contains) or additionalLanguages (hasSome). */
  languages: z.preprocess((v) => csvToStrings(v, 16), z.array(z.string()).optional()),
  minFollowers: z.coerce.number().int().positive().optional(),
  maxFollowers: z.coerce.number().int().positive().optional(),
  /** Min followers on a connected Meta/IG account only. */
  metaMinFollowers: z.coerce.number().int().nonnegative().optional(),
  /** Min followers on a connected YouTube account only. */
  youtubeMinFollowers: z.coerce.number().int().nonnegative().optional(),
  minEngagement: z.coerce.number().optional(),
  maxEngagement: z.coerce.number().optional(),
  minPrice: z.coerce.number().int().nonnegative().optional(),
  maxPrice: z.coerce.number().int().nonnegative().optional(),
  /** Filter rate rows: platform string on InfluencerRate (e.g. instagram, youtube). */
  ratePlatform: z.string().optional(),
  /** Filter rate rows: content type contains (case-insensitive). */
  contentType: z.string().optional(),
  serviceType: z.enum([
    "SHORT_VIDEO",
    "LONG_VIDEO",
    "IMAGE_POST",
    "STORY_STATUS",
    "CAROUSEL",
    "LIVE_STREAM",
  ]).optional(),
  maxDeliveryDays: z.coerce.number().int().positive().optional(),
  minRevisions: z.coerce.number().int().nonnegative().optional(),
  verifiedOnly: boolQuery,
  maxFakeFollowerScore: z.coerce.number().int().min(0).max(100).optional(),
  minProfileCompletion: z.coerce.number().int().min(0).max(100).optional(),
  minPortfolioCompletion: z.coerce.number().int().min(0).max(100).optional(),
  followerBucket: z.string().optional(),
  onboardingCompleted: boolQuery,
  hasRateCard: boolQuery,
  hasPortfolio: boolQuery,
  /** Exclude influencer user IDs (comma-separated). */
  excludeUserIds: z.preprocess((v) => csvToStrings(v, 100), z.array(z.string()).optional()),
  sort: z.preprocess(
    (v) => (v === undefined || v === null || v === "" ? undefined : String(v)),
    discoverSortSchema.optional(),
  ),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  page: z.coerce.number().int().min(1).optional(),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(8).max(128),
});

export const forgotPasswordSchema = z.object({
  email: z.string().email(),
});

export const resetPasswordSchema = z.object({
  email: z.string().email(),
  otp: z.string().regex(/^\d{6}$/),
  newPassword: z.string().min(8).max(128),
});

export const avatarUrlBodySchema = z.object({
  avatarUrl: z.union([z.string().trim().url().max(2000), z.literal("")]),
});

export const dealChatMessageSchema = z.object({
  body: z.string().trim().min(1).max(4000),
});

export const campaignTargetingSchema = z
  .object({
    platforms: z.array(z.string().trim().min(1)).max(32).optional(),
    categories: z.array(z.string().trim().min(1)).max(64).optional(),
    countries: z.array(z.string().trim().min(1)).max(64).optional(),
    minFollowers: z.coerce.number().int().nonnegative().nullable().optional(),
    maxFollowers: z.coerce.number().int().nonnegative().nullable().optional(),
    minEngagementRate: z.coerce.number().nonnegative().nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Provide at least one targeting field." });


export const directOutreachSchema = z.object({
  influencerUserId: z.string().min(1),
  initialMessage: z.string().trim().min(1).max(4000),
});

export const dealReviewSchema = z.object({
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().max(2000).optional(),
});



export const createDisputeSchema = z.object({
  reason: z.string().trim().min(10).max(2000),
  evidence: z.record(z.string(), z.unknown()).optional(),
});

export type CreateBrandInput = z.infer<typeof createBrandSchema>;
