import type { Request, Response } from "express";
import type { Prisma } from "@prisma/client";
import bcrypt from "bcrypt";
import { signBrandAccessToken } from "../utils/jwt.js";
import { envConfig } from "../utils/env.js";
import { uploadBufferToCloudinary } from "../utils/cloudinary.js";
import { getPrisma } from "../utils/prisma.js";
import { logger } from "../utils/logger.js";
import { sendBrandVerificationEmail, sendBrandPasswordResetEmail } from "../utils/mail.js";
import * as brandService from "./brand.service.js";
import {
  addParticipantDisputeMessage,
  listParticipantDisputeMessages,
} from "../disputes/dispute-message.service.js";
import { participantDisputeMessageSchema } from "../disputes/dispute-message.schema.js";
import {
  acceptInviteSchema,
  avatarUrlBodySchema,
  brandLoginSchema,
  brandRegistrationSchema,
  campaignTargetingSchema,
  campaignDeliverablesSchema,
  changePasswordSchema,
  createDisputeSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  counterOfferSchema,
  createBrandProfileSchema,
  createBrandSchema,
  createDealRequestSchema,
  dealChatMessageSchema,
  dealReviewSchema,
  directOutreachSchema,
  discoverQuerySchema,
  inviteInfluencerSchema,
  inviteMemberSchema,
  resendSchema,
  updateCampaignSchema,
  updateBrandProfileSchema,
  verifyBrandSchema,
  verifyOtpSchema,
} from "./brand.schema.js";


/** Demo-only; no gateway or persistence (avoids payment provider API keys). */
const DEMO_PAYMENT_METHODS = [
  {
    id: "demo_card_visa",
    type: "card",
    label: "Visa ···4242",
    last4: "4242",
    demo: true as const,
  },
  {
    id: "demo_upi",
    type: "upi",
    label: "demo@upi",
    demo: true as const,
  },
];

function routeParam(value: string | string[] | undefined): string {
  if (value == null) return "";
  const v = Array.isArray(value) ? value[0] : value;
  return v ?? "";
}

export const register = async (req: Request, res: Response) => {
  const parsed = brandRegistrationSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid request payload.",
      details: parsed.error.flatten(),
    });
  }

  const email = parsed.data.email.toLowerCase().trim();
  const existing = await brandService.findBrandMemberByEmail(email);

  if (existing) {
    return res.status(409).json({
      status: "error",
      message: "An account with this email already exists.",
    });
  }

  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  const otp = brandService.generateEmailOtp();
  const otpHash = brandService.getOtpHash(otp);
  const otpExpiresAt = new Date(Date.now() + 1000 * 60 * 10);

  await brandService.upsertSignupOtp({
    email,
    otpHash,
    otpExpiresAt,
    payload: {
      role: "BRAND" as const,
      passwordHash,
      companyName: parsed.data.companyName,
      ...(parsed.data.industry ? { industry: parsed.data.industry } : {}),
    },


  });


  let verificationEmailSent = false;
  if (envConfig.SEND_OTP_EMAIL_ON_REGISTER) {
    try {
      await sendBrandVerificationEmail({ to: email, otp });
      verificationEmailSent = true;
    } catch (error) {
      logger.error({ error, email }, "Failed to send brand verification email.");
    }
  }

  return res.status(201).json({
    status: "success",
    message: verificationEmailSent
      ? "OTP sent. Verify email to complete signup."
      : "OTP generated. OTP email is disabled in env; use returned OTP for testing.",
    data: {
      email,
      verificationEmailSent,
      ...(envConfig.DEBUG || !envConfig.SEND_OTP_EMAIL_ON_REGISTER
        ? { debugOtp: otp }
        : {}),
    },
  });
};

export const verifyEmail = async (req: Request, res: Response) => {
  const parsed = verifyOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid request payload.",
      details: parsed.error.flatten(),
    });
  }

  try {
    const member = await brandService.registerBrandAfterOtp({
      email: parsed.data.email,
      otp: parsed.data.otp,
    });
    const token = signBrandAccessToken({ 
      id: member.id, 
      email: member.email, 
      brandId: member.brandId, 
      brandRole: member.role 
    });
    return res.status(200).json({
      status: "success",
      message: "Signup completed successfully.",
      data: {
        token,
        user: { 
          id: member.id, 
          email: member.email, 
          brandId: member.brandId, 
          brandRole: member.role,
          status: member.status 
        },
      },
    });


  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid email or OTP.";
    const statusCode =
      message.includes("already exists")
        ? 409
        : message.includes("expired")
          ? 410
          : 400;
    return res.status(statusCode).json({ status: "error", message });
  }
};

export const resendVerification = async (req: Request, res: Response) => {
  const parsed = resendSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid request payload.",
      details: parsed.error.flatten(),
    });
  }

  const email = parsed.data.email.toLowerCase().trim();
  const pending = await brandService.findSignupOtpByEmail(email);
  if (!pending) {
    return res.status(404).json({
      status: "error",
      message: "No pending signup found for this email.",
    });
  }

  const payload = pending.payload as { role?: string; passwordHash?: string; companyName?: string; industry?: string };
  if (payload.role !== "BRAND" || !payload.passwordHash) {
    return res.status(400).json({
      status: "error",
      message: "Pending signup is not a brand registration.",
    });
  }

  const otp = brandService.generateEmailOtp();
  const otpHash = brandService.getOtpHash(otp);
  const otpExpiresAt = new Date(Date.now() + 1000 * 60 * 10);
  console.log(otp)
  await brandService.upsertSignupOtp({
    email,
    otpHash,
    otpExpiresAt,
    payload: {
      role: "BRAND",
      passwordHash: payload.passwordHash,
      ...(payload.companyName ? { companyName: payload.companyName } : {}),
      ...(payload.industry ? { industry: payload.industry } : {}),
    },
  });

  let verificationEmailSent = false;
  if (envConfig.SEND_OTP_EMAIL_ON_REGISTER) {
    try {
      await sendBrandVerificationEmail({ to: email, otp });
      verificationEmailSent = true;
    } catch (error) {
      logger.error({ error, email }, "Failed to resend brand verification email.");
    }
  }

  return res.status(200).json({
    status: "success",
    message: verificationEmailSent
      ? "Verification email sent."
      : "OTP generated. Email is disabled in env; use debugOtp for testing.",
    data: {
      email,
      verificationEmailSent,
      ...(envConfig.DEBUG || !envConfig.SEND_OTP_EMAIL_ON_REGISTER
        ? { debugOtp: otp }
        : {}),
    },
  });
};

export const forgotPassword = async (req: Request, res: Response) => {
  const parsed = forgotPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid request payload.",
      details: parsed.error.flatten(),
    });
  }

  const email = parsed.data.email.toLowerCase().trim();
  const member = await brandService.findBrandMemberByEmail(email);
  if (!member) {

    // Return success even if brand not found to prevent email enumeration
    return res.status(200).json({
      status: "success",
      message: "If an account exists with this email, a reset OTP has been sent.",
    });
  }

  const otp = brandService.generateEmailOtp();
  const otpHash = brandService.getOtpHash(otp);
  const otpExpiresAt = new Date(Date.now() + 1000 * 60 * 10);

  await brandService.upsertSignupOtp({
    email,
    otpHash,
    otpExpiresAt,
    payload: { role: "BRAND", type: "PASSWORD_RESET" },
  });

  let resetEmailSent = false;
  if (envConfig.SEND_OTP_EMAIL_ON_REGISTER) {
    try {
      await sendBrandPasswordResetEmail({ to: email, otp });
      resetEmailSent = true;
    } catch (error) {
      logger.error({ error, email }, "Failed to send brand password reset email.");
    }
  }

  return res.status(200).json({
    status: "success",
    message: resetEmailSent
      ? "Password reset OTP sent."
      : "OTP generated. Email is disabled in env; use debugOtp for testing.",
    data: {
      email,
      resetEmailSent,
      ...(envConfig.DEBUG || !envConfig.SEND_OTP_EMAIL_ON_REGISTER
        ? { debugOtp: otp }
        : {}),
    },
  });
};

export const resetPassword = async (req: Request, res: Response) => {
  const parsed = resetPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid request payload.",
      details: parsed.error.flatten(),
    });
  }

  const email = parsed.data.email.toLowerCase().trim();
  const otpHash = brandService.getOtpHash(parsed.data.otp);

  const pending = await brandService.findSignupOtpByEmail(email);
  if (!pending) {
    return res.status(400).json({ status: "error", message: "Invalid or expired OTP." });
  }

  if (pending.otpExpiresAt.getTime() < Date.now()) {
    return res.status(410).json({ status: "error", message: "OTP has expired." });
  }

  if (pending.otpHash !== otpHash) {
    return res.status(400).json({ status: "error", message: "Invalid OTP." });
  }

  const payload = pending.payload as { type?: string };
  if (payload.type !== "PASSWORD_RESET") {
    return res.status(400).json({ status: "error", message: "Invalid OTP type." });
  }

  const passwordHash = await bcrypt.hash(parsed.data.newPassword, 12);
  await brandService.updateBrandPassword(email, passwordHash);
  await (await import("../utils/prisma.js")).getPrisma().then(p => p.signupOtp.delete({ where: { email } }));

  return res.status(200).json({
    status: "success",
    message: "Password reset successfully. You can now login with your new password.",
  });
};

export const login = async (req: Request, res: Response) => {
  const parsed = brandLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid request payload.",
      details: parsed.error.flatten(),
    });
  }

  const email = parsed.data.email.toLowerCase().trim();
  const member = await brandService.findBrandMemberByEmail(email);
  if (
    !member ||
    !member.passwordHash ||
    !(await bcrypt.compare(parsed.data.password, member.passwordHash))
  ) {
    return res.status(401).json({
      status: "error",
      message: "Invalid email or password.",
    });
  }

  if (member.status === "SUSPENDED") {
    return res.status(403).json({ status: "error", message: "Account is suspended. Contact support." });
  }
  if (member.status === "DELETED") {
    return res.status(403).json({ status: "error", message: "Account not found." });
  }

  const token = signBrandAccessToken({ 
    id: member.id, 
    email: member.email, 
    brandId: member.brandId, 
    brandRole: member.role 
  });
  return res.status(200).json({
    status: "success",
    message: "Signed in successfully.",
    data: { 
      token, 
      user: { 
        id: member.id, 
        email: member.email, 
        brandId: member.brandId, 
        brandRole: member.role,
        status: member.status 
      } 
    },
  });


};

export const getAuthMe = async (req: Request, res: Response) => {
  const brandId = req.auth!.brandId!;
  const brand = await brandService.getBrandPublicProfile(brandId);
  if (!brand) {
    return res.status(404).json({ status: "error", message: "Brand account not found." });
  }
  return res.status(200).json({ 
    status: "success", 
    data: { 
      userId: req.auth!.userId,
      email: req.auth!.email,
      brandId: req.auth!.brandId,
      brandRole: req.auth!.brandRole,
      brand 
    } 
  });

};

export const getUsersMe = async (req: Request, res: Response) => {
  const brandId = req.auth!.brandId!;
  const brand = await brandService.getBrandPublicProfile(brandId);
  if (!brand) {
    return res.status(404).json({ status: "error", message: "Brand account not found." });
  }
  return res.status(200).json({ 
    status: "success", 
    data: { 
      userId: req.auth!.userId,
      email: req.auth!.email,
      brandId: req.auth!.brandId,
      brandRole: req.auth!.brandRole,
      brand 
    } 
  });

};


export const patchUsersMe = async (req: Request, res: Response) => {
  const brandId = req.auth!.brandId!;
  const parsed = updateBrandProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid payload.",
      details: parsed.error.flatten(),
    });
  }
  try {
    await brandService.updateBrandProfileRecord(brandId, parsed.data);
  } catch {
    return res.status(404).json({ status: "error", message: "Brand account not found." });
  }
  const brand = await brandService.getBrandPublicProfile(brandId);
  return res.status(200).json({ status: "success", message: "Profile updated.", data: { user: brand } });
};


export const createCampaign = async (req: Request, res: Response) => {
  const brandId = req.auth!.brandId!;
  const parsed = createBrandSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid request payload.",
      details: parsed.error.flatten(),
    });
  }
  const campaign = await brandService.createCampaign(brandId, parsed.data);
  return res.status(201).json({ status: "success", data: { campaign } });
};


export const getMyCampaigns = async (req: Request, res: Response) => {
  const campaigns = await brandService.listMyCampaigns(req.auth!.brandId!);
  return res.status(200).json({ status: "success", data: { campaigns } });
};


export const getCampaignById = async (req: Request, res: Response) => {
  const campaignId = routeParam(req.params.campaignId);
  if (!campaignId) return res.status(400).json({ status: "error", message: "campaignId required." });
  const campaign = await brandService.findCampaignForBrand(campaignId, req.auth!.brandId!);
  if (!campaign) return res.status(404).json({ status: "error", message: "Campaign not found." });
  return res.status(200).json({ status: "success", data: { campaign } });
};


export const patchCampaign = async (req: Request, res: Response) => {
  const campaignId = routeParam(req.params.campaignId);
  if (!campaignId) return res.status(400).json({ status: "error", message: "campaignId required." });
  const parsed = updateCampaignSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid request payload.",
      details: parsed.error.flatten(),
    });
  }
  const ok = await brandService.updateCampaign(
    campaignId,
    req.auth!.brandId!,
    parsed.data as Prisma.CampaignUpdateInput,
  );
  if (!ok) return res.status(404).json({ status: "error", message: "Campaign not found." });
  return res.status(200).json({ status: "success", message: "Campaign updated." });
};


export const publishCampaign = async (req: Request, res: Response) => {
  const campaignId = routeParam(req.params.campaignId);
  if (!campaignId) return res.status(400).json({ status: "error", message: "campaignId required." });
  const ok = await brandService.changeCampaignStatus(campaignId, req.auth!.brandId!, "PUBLISHED");
  if (!ok) return res.status(404).json({ status: "error", message: "Campaign not found." });
  return res.status(200).json({ status: "success", message: "Campaign published." });
};


export const pauseCampaign = async (req: Request, res: Response) => {
  const campaignId = routeParam(req.params.campaignId);
  if (!campaignId) return res.status(400).json({ status: "error", message: "campaignId required." });
  const ok = await brandService.changeCampaignStatus(campaignId, req.auth!.brandId!, "PAUSED");
  if (!ok) return res.status(404).json({ status: "error", message: "Campaign not found." });
  return res.status(200).json({ status: "success", message: "Campaign paused." });
};


export const inviteToCampaign = async (req: Request, res: Response) => {
  const campaignId = routeParam(req.params.campaignId);
  if (!campaignId) return res.status(400).json({ status: "error", message: "campaignId required." });
  const parsed = inviteInfluencerSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ status: "error", message: "Invalid payload.", details: parsed.error.flatten() });
  }
  const result = await brandService.inviteInfluencer(campaignId, req.auth!.brandId!, parsed.data);
  if (result === "campaign_not_found") return res.status(404).json({ status: "error", message: "Campaign not found." });
  if (result === "campaign_not_published") return res.status(409).json({ status: "error", message: "Campaign must be published before inviting creators." });
  if (result === "invite_already_exists") return res.status(409).json({ status: "error", message: "This influencer has already been invited to the campaign." });
  return res.status(201).json({ status: "success", data: { invite: result } });
};


export const getCampaignInvites = async (req: Request, res: Response) => {
  const campaignId = routeParam(req.params.campaignId);
  if (!campaignId) return res.status(400).json({ status: "error", message: "campaignId required." });
  const invites = await brandService.listCampaignInvites(campaignId, req.auth!.brandId!);
  return res.status(200).json({ status: "success", data: { invites } });
};


export const createDealRequest = async (req: Request, res: Response) => {
  const parsed = createDealRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ status: "error", message: "Invalid payload.", details: parsed.error.flatten() });
  }
  const deal = await brandService.createDealRequest(req.auth!.brandId!, req.auth!.userId, parsed.data);
  return res.status(201).json({ status: "success", data: { deal } });
};


export const listMyDeals = async (req: Request, res: Response) => {
  const deals = await brandService.listBrandDeals(req.auth!.brandId!);
  return res.status(200).json({ status: "success", data: { deals } });
};


export const getDealById = async (req: Request, res: Response) => {
  const dealId = routeParam(req.params.dealId);
  if (!dealId) return res.status(400).json({ status: "error", message: "dealId required." });
  const deal = await brandService.findBrandDeal(dealId, req.auth!.brandId!);
  if (!deal) return res.status(404).json({ status: "error", message: "Deal not found." });
  return res.status(200).json({ status: "success", data: { deal } });
};


export const counterDeal = async (req: Request, res: Response) => {
  const dealId = routeParam(req.params.dealId);
  if (!dealId) return res.status(400).json({ status: "error", message: "dealId required." });
  const parsed = counterOfferSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ status: "error", message: "Invalid payload.", details: parsed.error.flatten() });
  }
  const deal = await brandService.findBrandDeal(dealId, req.auth!.brandId!);
  if (!deal) return res.status(404).json({ status: "error", message: "Deal not found." });
  if (deal.status !== "NEGOTIATING") {
    return res.status(409).json({ status: "error", message: "Deal is not open for negotiation." });
  }
  try {
    await brandService.appendDealCounter(dealId, "BRAND", req.auth!.userId, parsed.data);
  } catch (error) {
    return res.status(409).json({
      status: "error",
      message: error instanceof Error ? error.message : "Could not send counter offer.",
    });
  }
  return res.status(200).json({ status: "success", message: "Counter offer added." });
};


export const acceptDeal = async (req: Request, res: Response) => {
  const dealId = routeParam(req.params.dealId);
  if (!dealId) return res.status(400).json({ status: "error", message: "dealId required." });
  const result = await brandService.transitionBrandDealIfStatus(
    dealId,
    req.auth!.brandId!,
    req.auth!.userId,
    ["NEGOTIATING"],
    "AGREED",
    "Brand accepted current terms.",
  );
  if (result === "not_found") return res.status(404).json({ status: "error", message: "Deal not found." });
  if (result === "invalid_state") return res.status(409).json({ status: "error", message: "Deal is not in negotiation." });
  return res.status(200).json({ status: "success", message: "Deal accepted." });
};


export const rejectDeal = async (req: Request, res: Response) => {
  const dealId = routeParam(req.params.dealId);
  if (!dealId) return res.status(400).json({ status: "error", message: "dealId required." });
  const result = await brandService.transitionBrandDealIfStatus(
    dealId,
    req.auth!.brandId!,
    req.auth!.userId,
    ["NEGOTIATING"],
    "CANCELLED",
    "Brand rejected this deal.",
  );
  if (result === "not_found") return res.status(404).json({ status: "error", message: "Deal not found." });
  if (result === "invalid_state") return res.status(409).json({ status: "error", message: "Deal is not in negotiation." });
  return res.status(200).json({ status: "success", message: "Deal rejected." });
};


export const withdrawDeal = async (req: Request, res: Response) => {
  const dealId = routeParam(req.params.dealId);
  if (!dealId) return res.status(400).json({ status: "error", message: "dealId required." });
  const result = await brandService.transitionBrandDealIfStatus(
    dealId,
    req.auth!.brandId!,
    req.auth!.userId,
    ["NEGOTIATING", "AGREED"],
    "CANCELLED",
    "Brand withdrew this deal.",
  );
  if (result === "not_found") return res.status(404).json({ status: "error", message: "Deal not found." });
  if (result === "invalid_state") return res.status(409).json({ status: "error", message: "Deal cannot be withdrawn at this stage." });
  return res.status(200).json({ status: "success", message: "Deal withdrawn." });
};


export const openDispute = async (req: Request, res: Response) => {
  const dealId = routeParam(req.params.dealId);
  if (!dealId) return res.status(400).json({ status: "error", message: "dealId required." });
  const parsed = createDisputeSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ status: "error", message: "Invalid payload.", details: parsed.error.flatten() });
  }
  const result = await brandService.createBrandDispute(dealId, req.auth!.brandId!, req.auth!.userId, parsed.data);
  if (result === "deal_not_found") return res.status(404).json({ status: "error", message: "Deal not found." });
  if (result === "invalid_state") return res.status(409).json({ status: "error", message: "Disputes can only be opened on agreed or in-progress deals." });
  if (result === "dispute_exists") return res.status(409).json({ status: "error", message: "An open dispute already exists for this deal." });
  return res.status(201).json({ status: "success", message: "Dispute opened.", data: { dispute: result } });
};

export const getDisputeMessages = async (req: Request, res: Response) => {
  const disputeId = routeParam(req.params.disputeId);
  if (!disputeId) return res.status(400).json({ status: "error", message: "disputeId required." });
  const messages = await listParticipantDisputeMessages(
    disputeId,
    "BRAND",
    req.auth!.brandId!,
  );
  if (!messages) return res.status(404).json({ status: "error", message: "Dispute not found." });
  return res.status(200).json({ status: "success", data: { messages } });
};

export const postDisputeMessage = async (req: Request, res: Response) => {
  const disputeId = routeParam(req.params.disputeId);
  if (!disputeId) return res.status(400).json({ status: "error", message: "disputeId required." });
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
    {
      role: "BRAND",
      brandId: req.auth!.brandId!,
      brandMemberId: req.auth!.userId,
    },
    parsed.data,
  );
  if (!result) return res.status(404).json({ status: "error", message: "Dispute not found." });
  if ("error" in result) {
    return res.status(409).json({
      status: "error",
      message: "Cannot add messages to a resolved or closed dispute.",
    });
  }
  return res.status(201).json({ status: "success", data: { message: result.message } });
};


export const markDealInProgress = async (req: Request, res: Response) => {
  const dealId = routeParam(req.params.dealId);
  if (!dealId) return res.status(400).json({ status: "error", message: "dealId required." });
  const result = await brandService.transitionBrandDealIfStatus(
    dealId,
    req.auth!.brandId!,
    req.auth!.userId,
    ["AGREED"],
    "IN_PROGRESS",
    "Brand marked deal as in progress.",
  );
  if (result === "not_found") {
    return res.status(404).json({ status: "error", message: "Deal not found." });
  }
  if (result === "invalid_state") {
    return res.status(409).json({ status: "error", message: "Deal must be agreed before starting work." });
  }
  return res.status(200).json({ status: "success", message: "Deal is now in progress." });
};


export const completeDeal = async (req: Request, res: Response) => {
  const dealId = routeParam(req.params.dealId);
  if (!dealId) return res.status(400).json({ status: "error", message: "dealId required." });
  const result = await brandService.transitionBrandDealIfStatus(
    dealId,
    req.auth!.brandId!,
    req.auth!.userId,
    ["IN_PROGRESS", "WORK_SUBMITTED"],
    "COMPLETED",
    "Brand marked deal as completed and released payment.",
  );
  if (result === "not_found") {
    return res.status(404).json({ status: "error", message: "Deal not found." });
  }
  if (result === "invalid_state") {
    return res.status(409).json({
      status: "error",
      message: "Deal must be in progress before completion.",
    });
  }
  return res.status(200).json({ status: "success", message: "Deal marked completed." });
};


export const getDealRounds = async (req: Request, res: Response) => {
  const dealId = routeParam(req.params.dealId);
  if (!dealId) return res.status(400).json({ status: "error", message: "dealId required." });
  const rounds = await brandService.listNegotiationRounds(dealId, req.auth!.brandId!);
  if (!rounds) return res.status(404).json({ status: "error", message: "Deal not found." });
  return res.status(200).json({ status: "success", data: { rounds } });
};


export const getDealMessages = async (req: Request, res: Response) => {
  const dealId = routeParam(req.params.dealId);
  if (!dealId) return res.status(400).json({ status: "error", message: "dealId required." });
  const messages = await brandService.listDealMessagesBrand(dealId, req.auth!.brandId!);
  if (!messages) return res.status(404).json({ status: "error", message: "Deal not found." });
  return res.status(200).json({ status: "success", data: { messages } });
};


export const postDealMessage = async (req: Request, res: Response) => {
  const dealId = routeParam(req.params.dealId);
  if (!dealId) return res.status(400).json({ status: "error", message: "dealId required." });
  const parsed = dealChatMessageSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid payload.",
      details: parsed.error.flatten(),
    });
  }
  const result = await brandService.postBrandDealChatMessage(
    dealId,
    req.auth!.brandId!,
    req.auth!.userId,
    parsed.data.body,
  );
  if (result === null) {
    return res.status(404).json({ status: "error", message: "Deal not found." });
  }
  if (result === "closed") {
    return res.status(409).json({ status: "error", message: "Cannot message on a closed deal." });
  }
  return res.status(201).json({ status: "success", data: { message: result } });
};




export const postDealReview = async (req: Request, res: Response) => {
  const dealId = routeParam(req.params.dealId);
  if (!dealId) return res.status(400).json({ status: "error", message: "dealId required." });
  const parsed = dealReviewSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid payload.",
      details: parsed.error.flatten(),
    });
  }
  const out = await brandService.createBrandDealReview(req.auth!.brandId!, req.auth!.userId, dealId, parsed.data);
  if ("error" in out) {
    if (out.error === "not_found") {
      return res.status(404).json({ status: "error", message: "Deal not found." });
    }
    if (out.error === "not_completed") {
      return res.status(409).json({
        status: "error",
        message: "You can only review a completed deal.",
      });
    }
    return res.status(409).json({ status: "error", message: "This deal was already reviewed." });
  }
  return res.status(201).json({ status: "success", data: { review: out.review } });
};


export const getInfluencerReviews = async (req: Request, res: Response) => {
  const influencerUserId = routeParam(req.params.influencerUserId);
  if (!influencerUserId) {
    return res.status(400).json({ status: "error", message: "influencerUserId required." });
  }
  const reviews = await brandService.listBrandReviewsForInfluencerUser(influencerUserId);
  return res.status(200).json({ status: "success", data: { reviews } });
};

export const getMyReviewsFromCreators = async (req: Request, res: Response) => {
  const reviews = await brandService.listInfluencerBrandReviewsForBrand(req.auth!.brandId!);
  return res.status(200).json({ status: "success", data: { reviews } });
};








export const getCampaignCloseImpact = async (req: Request, res: Response) => {
  const campaignId = routeParam(req.params.campaignId);
  if (!campaignId) return res.status(400).json({ status: "error", message: "campaignId required." });
  const impact = await brandService.getCampaignCloseImpact(campaignId, req.auth!.brandId!);
  if (!impact) return res.status(404).json({ status: "error", message: "Campaign not found." });
  return res.status(200).json({ status: "success", data: { impact } });
};


export const closeCampaign = async (req: Request, res: Response) => {
  const campaignId = routeParam(req.params.campaignId);
  if (!campaignId) return res.status(400).json({ status: "error", message: "campaignId required." });
  const ok = await brandService.closeCampaignForBrand(campaignId, req.auth!.brandId!);
  if (!ok) return res.status(404).json({ status: "error", message: "Campaign not found." });
  return res.status(200).json({ status: "success", message: "Campaign closed.", data: {} });
};


export const putCampaignTargeting = async (req: Request, res: Response) => {
  const campaignId = routeParam(req.params.campaignId);
  if (!campaignId) return res.status(400).json({ status: "error", message: "campaignId required." });
  const parsed = campaignTargetingSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid payload.",
      details: parsed.error.flatten(),
    });
  }
  const targeting = await brandService.upsertCampaignTargetingForBrand(
    campaignId,
    req.auth!.brandId!,
    parsed.data,
  );
  if (!targeting) return res.status(404).json({ status: "error", message: "Campaign not found." });
  return res.status(200).json({ status: "success", data: { targeting } });
};


export const getCampaignTargeting = async (req: Request, res: Response) => {
  const campaignId = routeParam(req.params.campaignId);
  if (!campaignId) return res.status(400).json({ status: "error", message: "campaignId required." });
  const campaign = await brandService.findCampaignForBrand(campaignId, req.auth!.brandId!);
  if (!campaign) return res.status(404).json({ status: "error", message: "Campaign not found." });
  const targeting = await brandService.getCampaignTargetingRow(campaignId);
  return res.status(200).json({ status: "success", data: { targeting } });
};

export const getCampaignDeliverables = async (req: Request, res: Response) => {
  const campaignId = routeParam(req.params.campaignId);
  if (!campaignId) return res.status(400).json({ status: "error", message: "campaignId required." });
  const campaign = await brandService.findCampaignForBrand(campaignId, req.auth!.brandId!);
  if (!campaign) return res.status(404).json({ status: "error", message: "Campaign not found." });
  const deliverables = await brandService.getCampaignDeliverables(campaignId);
  return res.status(200).json({ status: "success", data: { deliverables } });
};

export const putCampaignDeliverables = async (req: Request, res: Response) => {
  const campaignId = routeParam(req.params.campaignId);
  if (!campaignId) return res.status(400).json({ status: "error", message: "campaignId required." });
  const parsed = campaignDeliverablesSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ status: "error", message: "Invalid payload.", details: parsed.error.flatten() });
  }
  const deliverables = await brandService.putCampaignDeliverables(campaignId, req.auth!.brandId!, parsed.data.deliverables);
  if (!deliverables) return res.status(404).json({ status: "error", message: "Campaign not found." });
  return res.status(200).json({ status: "success", data: { deliverables } });
};




export const postDirectOutreach = async (req: Request, res: Response) => {
  const parsed = directOutreachSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid payload.",
      details: parsed.error.flatten(),
    });
  }
  try {
    const outreach = await brandService.createDirectOutreach(req.auth!.brandId!, parsed.data);
    return res.status(201).json({ status: "success", data: { outreach } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not create outreach.";
    return res.status(404).json({ status: "error", message });
  }
};


export const listDirectOutreach = async (req: Request, res: Response) => {
  const items = await brandService.listDirectOutreaches(req.auth!.brandId!);
  return res.status(200).json({ status: "success", data: { outreaches: items } });
};


export const getDirectOutreach = async (req: Request, res: Response) => {
  const id = routeParam(req.params.outreachId);
  if (!id) return res.status(400).json({ status: "error", message: "outreachId required." });
  const outreach = await brandService.getDirectOutreachForBrand(id, req.auth!.brandId!);
  if (!outreach) return res.status(404).json({ status: "error", message: "Outreach not found." });
  return res.status(200).json({ status: "success", data: { outreach } });
};


export const postProfile = async (req: Request, res: Response) => {
  const brandId = req.auth!.brandId!;
  const parsed = createBrandProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid payload.",
      details: parsed.error.flatten(),
    });
  }
  try {
    await brandService.updateBrandProfileRecord(brandId, parsed.data);
  } catch {
    return res.status(404).json({ status: "error", message: "Brand account not found." });
  }
  const profile = await brandService.getBrandPublicProfile(brandId);
  return res.status(201).json({ status: "success", data: { profile } });
};


export const getProfile = async (req: Request, res: Response) => {
  const profile = await brandService.getBrandPublicProfile(req.auth!.brandId!);
  if (!profile) {
    return res.status(404).json({ status: "error", message: "Brand account not found." });
  }
  return res.status(200).json({ status: "success", data: { profile } });
};


export const patchProfile = async (req: Request, res: Response) => {
  const brandId = req.auth!.brandId!;
  const parsed = updateBrandProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid payload.",
      details: parsed.error.flatten(),
    });
  }
  try {
    await brandService.updateBrandProfileRecord(brandId, parsed.data);
  } catch {
    return res.status(404).json({ status: "error", message: "Brand account not found." });
  }
  const profile = await brandService.getBrandPublicProfile(brandId);
  return res.status(200).json({
    status: "success",
    message: "Profile updated.",
    data: { profile },
  });
};


export const getPaymentMethods = async (_req: Request, res: Response) => {
  return res.status(200).json({
    status: "success",
    data: { paymentMethods: DEMO_PAYMENT_METHODS, demo: true },
  });
};

export const postPaymentMethod = async (_req: Request, res: Response) => {
  return res.status(201).json({
    status: "success",
    message: "Demo mode: billing is not connected; methods are static.",
    data: { paymentMethods: DEMO_PAYMENT_METHODS, demo: true },
  });
};

export const getNotifications = async (req: Request, res: Response) => {
  const { notifications, unreadCount } = await brandService.listBrandNotifications(
    req.auth!.brandId!,
    req.auth!.userId,
    20,
  );
  return res
    .status(200)
    .json({ status: "success", data: { notifications, unreadCount } });
};


export const postNotificationRead = async (req: Request, res: Response) => {
  const dealId = routeParam(req.params.notificationId);
  if (!dealId) {
    return res.status(400).json({ status: "error", message: "notificationId required." });
  }
  const ok = await brandService.markBrandDealNotificationRead(req.auth!.brandId!, req.auth!.userId, dealId);
  if (!ok) return res.status(404).json({ status: "error", message: "Notification not found." });
  return res.status(200).json({ status: "success", message: "Marked as read." });
};


export const postNotificationsReadAll = async (req: Request, res: Response) => {
  await brandService.markAllBrandDealNotificationsRead(req.auth!.brandId!, req.auth!.userId);
  return res.status(200).json({ status: "success", message: "All marked as read." });
};


export const changePassword = async (req: Request, res: Response) => {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid payload.",
      details: parsed.error.flatten(),
    });
  }
  try {
    await brandService.changeBrandMemberPassword(
      req.auth!.userId,
      parsed.data.currentPassword,
      parsed.data.newPassword,
    );
  } catch (error) {
    const msg = error instanceof Error ? error.message : "";
    if (msg === "INVALID_PASSWORD") {
      return res.status(401).json({ status: "error", message: "Current password is incorrect." });
    }
    if (msg === "PASSWORD_NOT_CONFIGURED") {
      return res.status(400).json({
        status: "error",
        message: "Password login is not configured for this account.",
      });
    }
    throw error;
  }
  return res.status(200).json({ status: "success", message: "Password updated." });
};


export const postUsersMeAvatar = async (req: Request, res: Response) => {
  const brandId = req.auth!.brandId!;
  const parsed = avatarUrlBodySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid payload.",
      details: parsed.error.flatten(),
    });
  }
  try {
    await brandService.updateBrandProfileRecord(brandId, {
      avatarUrl: parsed.data.avatarUrl === "" ? null : parsed.data.avatarUrl,
    });
  } catch {
    return res.status(404).json({ status: "error", message: "Brand account not found." });
  }
  const profile = await brandService.getBrandPublicProfile(brandId);
  return res.status(200).json({ status: "success", data: { profile } });
};


export const deletePaymentMethod = async (_req: Request, res: Response) => {
  return res.status(200).json({
    status: "success",
    message: "Demo mode: list unchanged.",
    data: { paymentMethods: DEMO_PAYMENT_METHODS, demo: true },
  });
};

export const discoverInfluencers = async (req: Request, res: Response) => {
  const parsed = discoverQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid query parameters.",
      details: parsed.error.flatten(),
    });
  }
  const result = await brandService.discoverInfluencers(parsed.data);
  return res.status(200).json({
    status: "success",
    data: {
      items: result.items,
      meta: { page: result.page, limit: result.limit, ...result.meta },
    },
  });
};

export const discoverInfluencerById = async (req: Request, res: Response) => {
  const profileId = routeParam(req.params.influencerProfileId);
  if (!profileId) {
    return res.status(400).json({ status: "error", message: "influencerProfileId required." });
  }
  const detail = await brandService.getDiscoverInfluencerByProfileId(profileId);
  if (!detail) {
    return res.status(404).json({ status: "error", message: "Influencer not found." });
  }
  return res.status(200).json({ status: "success", data: { influencer: detail } });
};

export const getDiscoverShortlist = async (req: Request, res: Response) => {
  const items = await brandService.listBrandShortlist(req.auth!.brandId!);
  return res.status(200).json({ status: "success", data: { items } });
};


export const addDiscoverShortlist = async (req: Request, res: Response) => {
  const influencerUserId = routeParam(req.params.influencerUserId);
  if (!influencerUserId) {
    return res.status(400).json({ status: "error", message: "influencerUserId required." });
  }
  try {
    await brandService.addToShortlist(req.auth!.brandId!, influencerUserId);
    return res.status(201).json({ status: "success", message: "Added to shortlist." });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not add to shortlist.";
    return res.status(404).json({ status: "error", message });
  }
};


export const removeDiscoverShortlist = async (req: Request, res: Response) => {
  const influencerUserId = routeParam(req.params.influencerUserId);
  if (!influencerUserId) {
    return res.status(400).json({ status: "error", message: "influencerUserId required." });
  }
  await brandService.removeFromShortlist(req.auth!.brandId!, influencerUserId);
  return res.status(200).json({ status: "success", message: "Removed from shortlist." });
};

/** TEAM MANAGEMENT CONTROLLERS */

export const getTeam = async (req: Request, res: Response) => {
  const members = await brandService.listBrandMembers(req.auth!.brandId!);
  return res.status(200).json({ status: "success", data: { members } });
};

export const inviteMember = async (req: Request, res: Response) => {
  const parsed = inviteMemberSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ status: "error", message: "Invalid payload.", details: parsed.error.flatten() });
  }
  try {
    const invite = await brandService.inviteBrandMember(req.auth!.brandId!, parsed.data);
    return res.status(201).json({ status: "success", message: "Member invited.", data: { invite } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not invite member.";
    return res.status(400).json({ status: "error", message });
  }
};

export const acceptInvite = async (req: Request, res: Response) => {
  const parsed = acceptInviteSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ status: "error", message: "Invalid payload.", details: parsed.error.flatten() });
  }
  try {
    const member = await brandService.acceptBrandInvite(parsed.data);
    return res.status(200).json({ status: "success", message: "Invitation accepted. You can now log in.", data: { memberId: member.id, email: member.email } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not accept invite.";
    const statusCode = message.includes("expired") ? 410 : message.includes("Invalid") ? 400 : 400;
    return res.status(statusCode).json({ status: "error", message });
  }
};

export const deleteMember = async (req: Request, res: Response) => {
  const memberId = routeParam(req.params.memberId);
  if (!memberId) return res.status(400).json({ status: "error", message: "memberId required." });
  try {
    await brandService.removeBrandMember(req.auth!.brandId!, memberId, req.auth!.userId);
    return res.status(200).json({ status: "success", message: "Member removed." });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not remove member.";
    return res.status(400).json({ status: "error", message });
  }
};

export const postUsersMeUploadAvatar = async (req: Request, res: Response) => {
  const brandId = req.auth!.brandId!;
  const file = (req as Request & { file?: { buffer: Buffer; mimetype: string } }).file;
  if (!file) {
    return res.status(400).json({ status: "error", message: "A file is required in form-data key `file`." });
  }
  if (!file.mimetype.startsWith("image/")) {
    return res.status(400).json({ status: "error", message: "Only image files are allowed." });
  }
  let avatarUrl: string;
  try {
    const uploaded = await uploadBufferToCloudinary({
      buffer: file.buffer,
      mimeType: file.mimetype,
      folder: "influencehub/brand-avatars",
      publicIdPrefix: "brand_avatar",
    });
    avatarUrl = uploaded.secureUrl;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Upload failed.";
    return res.status(502).json({ status: "error", message });
  }
  try {
    await brandService.updateBrandProfileRecord(brandId, { avatarUrl });
  } catch {
    return res.status(404).json({ status: "error", message: "Brand account not found." });
  }
  return res.status(200).json({ status: "success", data: { avatarUrl } });
};

/** DEAL WORK APPROVAL */

export const approveWork = async (req: Request, res: Response) => {
  try {
    const deal = await brandService.approveWork(String(req.params.dealId), req.auth!.brandId!);
    return res.status(200).json({ status: "success", data: deal });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not approve work.";
    return res.status(400).json({ status: "error", message });
  }
};

export const requestWorkRevision = async (req: Request, res: Response) => {
  try {
    const deal = await brandService.requestWorkRevision(String(req.params.dealId), req.auth!.brandId!, req.body.reason);
    return res.status(200).json({ status: "success", data: deal });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not request revision.";
    return res.status(400).json({ status: "error", message });
  }
};

export const getMatchingInfluencers = async (req: Request, res: Response) => {
  try {
    const result = await brandService.getMatchingInfluencers(String(req.params.campaignId), req.auth!.brandId!, req.query);
    return res.status(200).json({ status: "success", data: result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not fetch matching influencers.";
    return res.status(400).json({ status: "error", message });
  }
};

/** DEAL ATTACHMENTS */

export const uploadDealAttachment = async (req: Request, res: Response) => {
  const file = req.file;
  if (!file) {
    return res.status(400).json({ status: "error", message: "No file provided." });
  }

  const dealId = String(req.params.dealId);
  const brandId = req.auth!.brandId!;

  try {
    const prisma = await getPrisma();
    const deal = await prisma.deal.findFirst({
      where: { id: dealId, brandId },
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

/** VERIFICATION CONTROLLERS */

export const submitVerification = async (req: Request, res: Response) => {
  const parsed = verifyBrandSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ status: "error", message: "Invalid payload.", details: parsed.error.flatten() });
  }
  await brandService.submitBrandVerification(req.auth!.brandId!, parsed.data);
  return res.status(200).json({ status: "success", message: "Verification documents submitted for review." });
};

