import type { Request, Response } from "express";
import bcrypt from "bcrypt";
import { signAdminAccessToken } from "../utils/jwt.js";
import * as adminService from "./admin.service.js";
import {
  adminLoginSchema,
  createAdminUserSchema,
  paginationSchema,
  updateUserStatusSchema,
  updateCampaignStatusSchema,
  resolveDisputeSchema,
  updateDisputeStatusSchema,
  forceCancelDealSchema,
  disputeMessageSchema,
  logsQuerySchema,
} from "./admin.schema.js";

function routeParam(value: string | string[] | undefined): string {
  if (value == null) return "";
  const v = Array.isArray(value) ? value[0] : value;
  return v ?? "";
}

export const login = async (req: Request, res: Response) => {
  const parsed = adminLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid request payload.",
      details: parsed.error.flatten(),
    });
  }

  const email = parsed.data.email.toLowerCase().trim();
  const admin = await adminService.findAdminByEmail(email);
  if (
    !admin ||
    !admin.passwordHash ||
    !(await bcrypt.compare(parsed.data.password, admin.passwordHash))
  ) {
    return res.status(401).json({
      status: "error",
      message: "Invalid email or password.",
    });
  }

  const token = signAdminAccessToken({ id: admin.id, email: admin.email });
  return res.status(200).json({
    status: "success",
    message: "Signed in successfully.",
    data: {
      token,
      user: { id: admin.id, email: admin.email, status: admin.status },
    },
  });
};

export const getOverview = async (_req: Request, res: Response) => {
  const overview = await adminService.getAdminOverview();
  return res.status(200).json({ status: "success", data: { overview } });
};

export const getPendingVerifications = async (_req: Request, res: Response) => {
  const brands = await adminService.listPendingVerifications();
  return res.status(200).json({ status: "success", data: { brands } });
};

export const approveVerification = async (req: Request, res: Response) => {
  const brandId = String(req.params.brandId);
  const { status } = req.body;

  if (status !== "VERIFIED" && status !== "REJECTED") {
    return res.status(400).json({ status: "error", message: "Invalid status. Must be VERIFIED or REJECTED." });
  }

  const brand = await adminService.updateBrandVerificationStatus(brandId, status);
  await adminService.logAdminAction(req.auth!.userId, "BRAND", brandId, "UPDATE_VERIFICATION", { status });

  return res.status(200).json({
    status: "success",
    message: `Brand verification ${status.toLowerCase()} successfully.`,
    data: { brand }
  });
};

// ==========================================
// Users (Influencers)
// ==========================================

export const getUsers = async (req: Request, res: Response) => {
  const parsedQuery = paginationSchema.safeParse(req.query);
  if (!parsedQuery.success) {
    return res.status(400).json({ status: "error", message: "Invalid query parameters." });
  }
  const q = typeof req.query.q === "string" ? req.query.q.trim() || undefined : undefined;
  const data = await adminService.listUsers(parsedQuery.data.page, parsedQuery.data.limit, q);
  return res.status(200).json({ status: "success", data });
};

export const getUser = async (req: Request, res: Response) => {
  const id = routeParam(req.params.id);
  const user = await adminService.getUserById(id);
  if (!user) {
    return res.status(404).json({ status: "error", message: "User not found." });
  }
  return res.status(200).json({ status: "success", data: { user } });
};

export const updateUserStatus = async (req: Request, res: Response) => {
  const parsed = updateUserStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ status: "error", message: "Invalid payload." });
  }
  const id = routeParam(req.params.id);
  const user = await adminService.updateUserStatus(id, parsed.data.status);
  await adminService.logAdminAction(req.auth!.userId, "USER", id, "UPDATE_STATUS", { status: parsed.data.status });

  return res.status(200).json({ status: "success", data: { user } });
};

// ==========================================
// Brands
// ==========================================

export const getBrands = async (req: Request, res: Response) => {
  const parsedQuery = paginationSchema.safeParse(req.query);
  if (!parsedQuery.success) {
    return res.status(400).json({ status: "error", message: "Invalid query parameters." });
  }
  const q = typeof req.query.q === "string" ? req.query.q.trim() || undefined : undefined;
  const verificationStatus = typeof req.query.verificationStatus === "string" ? req.query.verificationStatus || undefined : undefined;
  const data = await adminService.listBrands(parsedQuery.data.page, parsedQuery.data.limit, q, verificationStatus);
  return res.status(200).json({ status: "success", data });
};

export const getBrand = async (req: Request, res: Response) => {
  const id = routeParam(req.params.id);
  const brand = await adminService.getBrandById(id);
  if (!brand) {
    return res.status(404).json({ status: "error", message: "Brand not found." });
  }
  return res.status(200).json({ status: "success", data: { brand } });
};

export const updateBrandMemberStatus = async (req: Request, res: Response) => {
  const parsed = updateUserStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ status: "error", message: "Invalid payload." });
  }
  const memberId = routeParam(req.params.memberId);
  const member = await adminService.updateBrandMemberStatus(memberId, parsed.data.status);
  await adminService.logAdminAction(req.auth!.userId, "BRAND_MEMBER", memberId, "UPDATE_STATUS", { status: parsed.data.status });

  return res.status(200).json({ status: "success", data: { member } });
};

// ==========================================
// Campaigns
// ==========================================

export const getCampaigns = async (req: Request, res: Response) => {
  const parsedQuery = paginationSchema.safeParse(req.query);
  if (!parsedQuery.success) {
    return res.status(400).json({ status: "error", message: "Invalid query parameters." });
  }
  const q = typeof req.query.q === "string" ? req.query.q.trim() || undefined : undefined;
  const status = typeof req.query.status === "string" ? req.query.status || undefined : undefined;
  const data = await adminService.listCampaigns(parsedQuery.data.page, parsedQuery.data.limit, q, status);
  return res.status(200).json({ status: "success", data });
};

export const getCampaign = async (req: Request, res: Response) => {
  const id = routeParam(req.params.id);
  const campaign = await adminService.getCampaignById(id);
  if (!campaign) {
    return res.status(404).json({ status: "error", message: "Campaign not found." });
  }
  return res.status(200).json({ status: "success", data: { campaign } });
};

export const updateCampaignStatus = async (req: Request, res: Response) => {
  const parsed = updateCampaignStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ status: "error", message: "Invalid payload." });
  }
  const id = routeParam(req.params.id);
  const campaign = await adminService.updateCampaignStatus(id, parsed.data.status);
  await adminService.logAdminAction(req.auth!.userId, "CAMPAIGN", id, "UPDATE_STATUS", { status: parsed.data.status });

  return res.status(200).json({ status: "success", data: { campaign } });
};

// ==========================================
// Deals
// ==========================================

export const getDeals = async (req: Request, res: Response) => {
  const parsedQuery = paginationSchema.safeParse(req.query);
  if (!parsedQuery.success) {
    return res.status(400).json({ status: "error", message: "Invalid query parameters." });
  }
  const status = typeof req.query.status === "string" ? req.query.status || undefined : undefined;
  const data = await adminService.listDeals(parsedQuery.data.page, parsedQuery.data.limit, status);
  return res.status(200).json({ status: "success", data });
};

export const getDeal = async (req: Request, res: Response) => {
  const id = routeParam(req.params.id);
  const deal = await adminService.getDealById(id);
  if (!deal) {
    return res.status(404).json({ status: "error", message: "Deal not found." });
  }
  return res.status(200).json({ status: "success", data: { deal } });
};

// ==========================================
// Disputes
// ==========================================

export const getDisputes = async (req: Request, res: Response) => {
  const parsedQuery = paginationSchema.safeParse(req.query);
  if (!parsedQuery.success) {
    return res.status(400).json({ status: "error", message: "Invalid query parameters." });
  }
  const status = typeof req.query.status === "string" ? req.query.status || undefined : undefined;
  const data = await adminService.listDisputes(parsedQuery.data.page, parsedQuery.data.limit, status);
  return res.status(200).json({ status: "success", data });
};

export const getDispute = async (req: Request, res: Response) => {
  const id = routeParam(req.params.id);
  const dispute = await adminService.getDisputeById(id);
  if (!dispute) {
    return res.status(404).json({ status: "error", message: "Dispute not found." });
  }
  return res.status(200).json({ status: "success", data: { dispute } });
};

export const updateDisputeStatus = async (req: Request, res: Response) => {
  const parsed = updateDisputeStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ status: "error", message: "Invalid payload.", details: parsed.error.flatten() });
  }

  const id = routeParam(req.params.id);
  const result = await adminService.updateDisputeStatus(id, parsed.data.status);
  if (!result) {
    return res.status(404).json({ status: "error", message: "Dispute not found." });
  }
  if ("error" in result) {
    return res.status(409).json({ status: "error", message: "Resolved disputes cannot be moved back to review." });
  }

  await adminService.logAdminAction(req.auth!.userId, "DISPUTE", id, "UPDATE_DISPUTE_STATUS", {
    status: result.status,
  });
  return res.status(200).json({ status: "success", data: { dispute: result } });
};

export const resolveDispute = async (req: Request, res: Response) => {
  const parsed = resolveDisputeSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ status: "error", message: "Invalid payload.", details: parsed.error.flatten() });
  }
  const id = routeParam(req.params.id);
  const decision = [
    `Outcome: ${parsed.data.outcome.replaceAll("_", " ")}`,
    parsed.data.decision,
    `Corrective action: ${parsed.data.correctiveAction}`,
    parsed.data.settlementAmountBrand != null
      ? `Brand settlement: ₹${parsed.data.settlementAmountBrand.toLocaleString("en-IN")}`
      : null,
    parsed.data.settlementAmountInfluencer != null
      ? `Influencer settlement: ₹${parsed.data.settlementAmountInfluencer.toLocaleString("en-IN")}`
      : null,
    parsed.data.platformFeeAmount != null
      ? `Platform fee: ₹${parsed.data.platformFeeAmount.toLocaleString("en-IN")}`
      : null,
  ].filter(Boolean).join("\n\n");
  const result = await adminService.resolveDispute(
    id,
    req.auth!.userId,
    decision,
    parsed.data.settlementAmountBrand,
    parsed.data.settlementAmountInfluencer,
    parsed.data.platformFeeAmount,
    parsed.data.notes,
  );

  if (!result) {
    return res.status(404).json({ status: "error", message: "Dispute not found." });
  }
  if ("error" in result) {
    return res.status(409).json({ status: "error", message: "Dispute is already resolved or closed." });
  }

  await adminService.logAdminAction(req.auth!.userId, "DISPUTE", id, "RESOLVE_DISPUTE", {
    outcome: parsed.data.outcome,
    decision: parsed.data.decision,
    resolutionId: result.resolution.id,
  });

  return res.status(200).json({ status: "success", data: result });
};

// ==========================================
// Admin user management
// ==========================================

export const createAdminUser = async (req: Request, res: Response) => {
  const parsed = createAdminUserSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ status: "error", message: "Invalid payload.", details: parsed.error.flatten() });
  }
  try {
    const admin = await adminService.createAdminUser(parsed.data.email, parsed.data.password);
    await adminService.logAdminAction(req.auth!.userId, "ADMIN_USER", admin.id, "CREATE_ADMIN", { email: admin.email });
    return res.status(201).json({ status: "success", message: "Admin user created.", data: { id: admin.id, email: admin.email } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not create admin user.";
    return res.status(409).json({ status: "error", message });
  }
};

// ==========================================
// Influencers
// ==========================================

export const getInfluencers = async (req: Request, res: Response) => {
  const parsedQuery = logsQuerySchema.pick({ page: true, limit: true }).extend({ q: logsQuerySchema.shape.adminUserId }).safeParse(req.query);
  if (!parsedQuery.success) {
    return res.status(400).json({ status: "error", message: "Invalid query parameters." });
  }
  const { page, limit } = parsedQuery.data;
  const q = typeof req.query.q === "string" ? req.query.q.trim() || undefined : undefined;
  const data = await adminService.listInfluencers(page, limit, q);
  return res.status(200).json({ status: "success", data });
};

export const getInfluencer = async (req: Request, res: Response) => {
  const id = routeParam(req.params.id);
  const user = await adminService.getInfluencerById(id);
  if (!user || !user.influencerProfile) {
    return res.status(404).json({ status: "error", message: "Influencer not found." });
  }
  return res.status(200).json({ status: "success", data: { user } });
};

// ==========================================
// Deal force-cancel
// ==========================================

export const forceCancelDeal = async (req: Request, res: Response) => {
  const parsed = forceCancelDealSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ status: "error", message: "Invalid payload.", details: parsed.error.flatten() });
  }
  const id = routeParam(req.params.id);
  const result = await adminService.forceCancelDeal(id, req.auth!.userId, parsed.data.reason);
  if (!result) {
    return res.status(404).json({ status: "error", message: "Deal not found." });
  }
  if ("error" in result && result.error === "already_terminal") {
    return res.status(409).json({ status: "error", message: "Deal is already completed or cancelled." });
  }
  await adminService.logAdminAction(req.auth!.userId, "DEAL", id, "FORCE_CANCEL", { reason: parsed.data.reason });
  return res.status(200).json({ status: "success", message: "Deal cancelled.", data: { deal: result.deal } });
};

// ==========================================
// Dispute messages
// ==========================================

export const getDisputeMessages = async (req: Request, res: Response) => {
  const id = routeParam(req.params.id);
  const messages = await adminService.listDisputeMessages(id);
  return res.status(200).json({ status: "success", data: { messages } });
};

export const postDisputeMessage = async (req: Request, res: Response) => {
  const parsed = disputeMessageSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ status: "error", message: "Invalid payload.", details: parsed.error.flatten() });
  }
  const id = routeParam(req.params.id);
  const result = await adminService.addDisputeMessage(
    id,
    req.auth!.userId,
    parsed.data.content,
    parsed.data.audience,
    parsed.data.kind,
  );
  if (!result) {
    return res.status(404).json({ status: "error", message: "Dispute not found." });
  }
  if ("error" in result && result.error === "dispute_closed") {
    return res.status(409).json({ status: "error", message: "Cannot add messages to a resolved or closed dispute." });
  }
  return res.status(201).json({ status: "success", data: { message: result.message } });
};

// Admin notifications

export const getAdminNotifications = async (req: Request, res: Response) => {
  const parsed = paginationSchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ status: "error", message: "Invalid query parameters." });
  }
  const data = await adminService.listAdminNotifications(
    req.auth!.userId,
    parsed.data.page,
    parsed.data.limit,
  );
  return res.status(200).json({ status: "success", data });
};

export const markAdminNotificationRead = async (req: Request, res: Response) => {
  const id = routeParam(req.params.id);
  const notification = await adminService.markAdminNotificationRead(
    req.auth!.userId,
    id,
  );
  if (!notification) {
    return res.status(404).json({ status: "error", message: "Notification not found." });
  }
  return res.status(200).json({
    status: "success",
    data: { notification },
  });
};

export const markAllAdminNotificationsRead = async (req: Request, res: Response) => {
  const result = await adminService.markAllAdminNotificationsRead(req.auth!.userId);
  return res.status(200).json({ status: "success", data: result });
};

// ==========================================
// Action logs
// ==========================================

export const getActionLogs = async (req: Request, res: Response) => {
  const parsed = logsQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ status: "error", message: "Invalid query parameters." });
  }
  const { page, limit, adminUserId, entityType } = parsed.data;
  const data = await adminService.listActionLogs(page, limit, adminUserId, entityType);
  return res.status(200).json({ status: "success", data });
};
