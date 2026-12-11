import { Router } from "express";
import { requireAuth, requireAdmin } from "../middleware/auth.js";
import * as adminController from "./admin.controller.js";

export const adminRouter = Router();

adminRouter.post("/auth/login", adminController.login);
adminRouter.get(
  "/overview",
  requireAuth,
  requireAdmin,
  adminController.getOverview,
);

adminRouter.get(
  "/brands/pending-verification",
  requireAuth,
  requireAdmin,
  adminController.getPendingVerifications,
);

adminRouter.post(
  "/brands/:brandId/verify",
  requireAuth,
  requireAdmin,
  adminController.approveVerification,
);

// Users
adminRouter.get("/users", requireAuth, requireAdmin, adminController.getUsers);
adminRouter.get("/users/:id", requireAuth, requireAdmin, adminController.getUser);
adminRouter.patch("/users/:id/status", requireAuth, requireAdmin, adminController.updateUserStatus);

// Brands
adminRouter.get("/brands", requireAuth, requireAdmin, adminController.getBrands);
adminRouter.get("/brands/:id", requireAuth, requireAdmin, adminController.getBrand);
adminRouter.patch("/brands/:brandId/members/:memberId/status", requireAuth, requireAdmin, adminController.updateBrandMemberStatus);

// Campaigns
adminRouter.get("/campaigns", requireAuth, requireAdmin, adminController.getCampaigns);
adminRouter.get("/campaigns/:id", requireAuth, requireAdmin, adminController.getCampaign);
adminRouter.patch("/campaigns/:id/status", requireAuth, requireAdmin, adminController.updateCampaignStatus);

// Influencers
adminRouter.get("/influencers", requireAuth, requireAdmin, adminController.getInfluencers);
adminRouter.get("/influencers/:id", requireAuth, requireAdmin, adminController.getInfluencer);

// Deals
adminRouter.get("/deals", requireAuth, requireAdmin, adminController.getDeals);
adminRouter.get("/deals/:id", requireAuth, requireAdmin, adminController.getDeal);
adminRouter.patch("/deals/:id/force-cancel", requireAuth, requireAdmin, adminController.forceCancelDeal);

// Disputes
adminRouter.get("/disputes", requireAuth, requireAdmin, adminController.getDisputes);
adminRouter.get("/disputes/:id", requireAuth, requireAdmin, adminController.getDispute);
adminRouter.patch("/disputes/:id/status", requireAuth, requireAdmin, adminController.updateDisputeStatus);
adminRouter.post("/disputes/:id/resolve", requireAuth, requireAdmin, adminController.resolveDispute);
adminRouter.get("/disputes/:id/messages", requireAuth, requireAdmin, adminController.getDisputeMessages);
adminRouter.post("/disputes/:id/messages", requireAuth, requireAdmin, adminController.postDisputeMessage);

// Notifications
adminRouter.get("/notifications", requireAuth, requireAdmin, adminController.getAdminNotifications);
adminRouter.patch("/notifications/:id/read", requireAuth, requireAdmin, adminController.markAdminNotificationRead);
adminRouter.post("/notifications/read-all", requireAuth, requireAdmin, adminController.markAllAdminNotificationsRead);

// Action logs
adminRouter.get("/logs", requireAuth, requireAdmin, adminController.getActionLogs);

// Admin user management (only existing admins can create new admins)
adminRouter.post("/users/admin", requireAuth, requireAdmin, adminController.createAdminUser);
