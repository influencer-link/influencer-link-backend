import { z } from "zod";
import { validateServicePlatformCompatibility } from "../utils/service-compatibility.js";

export const profileBasicsSchema = z.object({
  displayName: z.string().min(2).max(80),
  username: z
    .string()
    .min(3)
    .max(30)
    .regex(/^[a-zA-Z0-9_]+$/, "Username can only contain letters, numbers, and underscores.")
    .optional(),
  bio: z.string().max(500).optional(),
  avatarUrl: z.string().url().optional(),
  location: z.string().max(100).optional(),
  country: z.string().max(60).optional(),
});

export const categoriesSchema = z.object({
  categories: z
    .array(z.string().min(1).max(60))
    .min(1, "Select at least one category.")
    .max(10),
  niches: z
    .array(z.string().min(1).max(60))
    .max(10)
    .optional()
    .default([]),
  primaryLanguage: z.string().max(30).optional(),
  additionalLanguages: z
    .array(z.string().max(30))
    .max(10)
    .optional()
    .default([]),
});

export const firstRateSchema = z.object({
  platforms: z.array(z.enum(["INSTAGRAM", "FACEBOOK", "YOUTUBE"])).min(1, "Select at least one platform."),
  serviceType: z.enum([
    "SHORT_VIDEO",
    "LONG_VIDEO",
    "IMAGE_POST",
    "STORY_STATUS",
    "CAROUSEL",
    "LIVE_STREAM",
  ]),
  basePriceInr: z.number().int().positive(),
  deliveryDays: z.number().int().positive().optional(),
  revisionsIncluded: z.number().int().min(0).optional(),
  serviceDescription: z.string().max(500).optional(),
  deliverablesSummary: z.string().max(500).optional(),
  customQuoteAllowed: z.boolean().optional(),
}).refine(
  (data) => validateServicePlatformCompatibility(data.serviceType as any, data.platforms as any),
  {
    message: "Incompatible service type and platform combination.",
    path: ["platforms"],
  },
);

export const firstPortfolioSchema = z.object({
  platform: z.string().min(1).max(30),
  url: z.string().url(),
  title: z.string().max(200).optional(),
  description: z.string().max(500).optional(),
});

export const wizardStepSchema = z.object({
  step: z.number().int().min(0).max(50),
});

export const onboardingSaveSchema = z.object({
  wizardStep: z.number().int().min(0).max(50).optional(),
  profileBasics: profileBasicsSchema.optional(),
  categories: categoriesSchema.optional(),
  rate: firstRateSchema.optional(),
  portfolio: firstPortfolioSchema.optional(),
});
