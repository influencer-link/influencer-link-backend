import { z } from "zod";

export const adminLoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
});

export const updateUserStatusSchema = z.object({
  status: z.enum(["ACTIVE", "SUSPENDED", "DELETED"]),
});

export const updateCampaignStatusSchema = z.object({
  status: z.enum(["DRAFT", "PUBLISHED", "PAUSED", "CLOSED"]),
});

export const resolveDisputeSchema = z.object({
  outcome: z.enum(["INFLUENCER_FAVOURED", "BRAND_FAVOURED", "PARTIAL_SETTLEMENT"]),
  decision: z.string().trim().min(10, "Decision details must be at least 10 characters long."),
  correctiveAction: z.string().trim().min(3),
  settlementAmountBrand: z.number().int().min(0).optional(),
  settlementAmountInfluencer: z.number().int().min(0).optional(),
  platformFeeAmount: z.number().int().min(0).optional(),
  notes: z.string().optional(),
});

export const updateDisputeStatusSchema = z.object({
  status: z.enum(["UNDER_REVIEW"]),
});

export const createAdminUserSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
});

export const forceCancelDealSchema = z.object({
  reason: z.string().trim().min(10, "Reason must be at least 10 characters.").max(1000),
});

export const disputeMessageSchema = z.object({
  content: z.string().trim().min(1).max(5000),
  audience: z.enum(["BRAND", "INFLUENCER", "BOTH"]).default("BOTH"),
  kind: z.enum(["MESSAGE", "EVIDENCE_REQUEST"]).default("MESSAGE"),
});

export const logsQuerySchema = paginationSchema.extend({
  adminUserId: z.string().optional(),
  entityType: z.string().optional(),
});
