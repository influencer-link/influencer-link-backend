import { Router } from "express";
import * as brandController from "./brand.controller.js";
import { requireAuth, requireBrand, requireBrandRole, requireVerifiedBrand } from "../middleware/auth.js";
import { uploadSingleMedia } from "../middleware/upload.js";



export const brandRouter = Router();

brandRouter.post("/auth/register", brandController.register);
brandRouter.post("/auth/verify-email", brandController.verifyEmail);
brandRouter.post("/auth/resend-verification", brandController.resendVerification);
brandRouter.post("/auth/login", brandController.login);
brandRouter.post("/auth/forgot-password", brandController.forgotPassword);
brandRouter.post("/auth/reset-password", brandController.resetPassword);
brandRouter.post("/auth/accept-invite", brandController.acceptInvite);
brandRouter.post(
  "/auth/change-password",
  requireAuth,
  requireBrand,
  brandController.changePassword,
);
brandRouter.get("/auth/me", requireAuth, requireBrand, brandController.getAuthMe);

brandRouter.get("/users/me", requireAuth, requireBrand, brandController.getUsersMe);
brandRouter.patch("/users/me", requireAuth, requireBrand, brandController.patchUsersMe);
brandRouter.post(
  "/users/me/avatar",
  requireAuth,
  requireBrand,
  brandController.postUsersMeAvatar,
);
brandRouter.post(
  "/users/me/upload-avatar",
  requireAuth,
  requireBrand,
  uploadSingleMedia,
  brandController.postUsersMeUploadAvatar,
);

brandRouter.post("/profile", requireAuth, requireBrand, brandController.postProfile);
brandRouter.get("/profile/me", requireAuth, requireBrand, brandController.getProfile);
brandRouter.patch("/profile/me", requireAuth, requireBrand, requireBrandRole(["OWNER", "ADMIN"]), brandController.patchProfile);


brandRouter.get(
  "/payment-methods",
  requireAuth,
  requireBrand,
  brandController.getPaymentMethods,
);
brandRouter.post(
  "/payment-methods",
  requireAuth,
  requireBrand,
  requireBrandRole(["OWNER", "ADMIN"]),
  brandController.postPaymentMethod,
);

brandRouter.delete(
  "/payment-methods/:methodId",
  requireAuth,
  requireBrand,
  requireBrandRole(["OWNER", "ADMIN"]),
  brandController.deletePaymentMethod,
);


brandRouter.get(
  "/influencers/:influencerUserId/reviews",
  requireAuth,
  requireBrand,
  brandController.getInfluencerReviews,
);
brandRouter.get(
  "/me/reviews-from-creators",
  requireAuth,
  requireBrand,
  brandController.getMyReviewsFromCreators,
);

brandRouter.get(
  "/discover/influencers",
  requireAuth,
  requireBrand,
  requireVerifiedBrand,
  brandController.discoverInfluencers,
);

brandRouter.get(
  "/discover/influencers/:influencerProfileId",
  requireAuth,
  requireBrand,
  requireVerifiedBrand,
  brandController.discoverInfluencerById,
);
brandRouter.get(
  "/discover/shortlist",
  requireAuth,
  requireBrand,
  brandController.getDiscoverShortlist,
);
brandRouter.post(
  "/discover/shortlist/:influencerUserId",
  requireAuth,
  requireBrand,
  requireVerifiedBrand,
  brandController.addDiscoverShortlist,
);

brandRouter.delete(
  "/discover/shortlist/:influencerUserId",
  requireAuth,
  requireBrand,
  brandController.removeDiscoverShortlist,
);

brandRouter.post("/outreach", requireAuth, requireBrand, requireVerifiedBrand, brandController.postDirectOutreach);

brandRouter.get("/outreach/me", requireAuth, requireBrand, brandController.listDirectOutreach);
brandRouter.get(
  "/outreach/:outreachId",
  requireAuth,
  requireBrand,
  brandController.getDirectOutreach,
);

brandRouter.post("/campaigns", requireAuth, requireBrand, requireVerifiedBrand, brandController.createCampaign);

brandRouter.get("/campaigns/me", requireAuth, requireBrand, brandController.getMyCampaigns);
brandRouter.get(
  "/campaigns/:campaignId/targeting",
  requireAuth,
  requireBrand,
  brandController.getCampaignTargeting,
);
brandRouter.put(
  "/campaigns/:campaignId/targeting",
  requireAuth,
  requireBrand,
  brandController.putCampaignTargeting,
);
brandRouter.get(
  "/campaigns/:campaignId/close-impact",
  requireAuth,
  requireBrand,
  brandController.getCampaignCloseImpact,
);
brandRouter.post(
  "/campaigns/:campaignId/close",
  requireAuth,
  requireBrand,
  brandController.closeCampaign,
);
brandRouter.get(
  "/campaigns/:campaignId",
  requireAuth,
  requireBrand,
  brandController.getCampaignById,
);
brandRouter.patch(
  "/campaigns/:campaignId",
  requireAuth,
  requireBrand,
  brandController.patchCampaign,
);
brandRouter.post(
  "/campaigns/:campaignId/publish",
  requireAuth,
  requireBrand,
  requireVerifiedBrand,
  brandController.publishCampaign,
);

brandRouter.post(
  "/campaigns/:campaignId/pause",
  requireAuth,
  requireBrand,
  brandController.pauseCampaign,
);
brandRouter.post(
  "/campaigns/:campaignId/invite",
  requireAuth,
  requireBrand,
  requireVerifiedBrand,
  brandController.inviteToCampaign,
);

brandRouter.get(
  "/campaigns/:campaignId/invites",
  requireAuth,
  requireBrand,
  brandController.getCampaignInvites,
);

brandRouter.get(
  "/campaigns/:campaignId/deliverables",
  requireAuth,
  requireBrand,
  brandController.getCampaignDeliverables,
);
brandRouter.put(
  "/campaigns/:campaignId/deliverables",
  requireAuth,
  requireBrand,
  brandController.putCampaignDeliverables,
);

brandRouter.post("/deals/requests", requireAuth, requireBrand, requireVerifiedBrand, brandController.createDealRequest);

brandRouter.get("/deals/me", requireAuth, requireBrand, brandController.listMyDeals);
brandRouter.get(
  "/deals/:dealId/rounds",
  requireAuth,
  requireBrand,
  brandController.getDealRounds,
);
brandRouter.get(
  "/deals/:dealId/messages",
  requireAuth,
  requireBrand,
  brandController.getDealMessages,
);
brandRouter.post(
  "/deals/:dealId/messages",
  requireAuth,
  requireBrand,
  brandController.postDealMessage,
);
brandRouter.post(
  "/deals/:dealId/dispute",
  requireAuth,
  requireBrand,
  brandController.openDispute,
);
brandRouter.get(
  "/disputes/:disputeId/messages",
  requireAuth,
  requireBrand,
  brandController.getDisputeMessages,
);
brandRouter.post(
  "/disputes/:disputeId/messages",
  requireAuth,
  requireBrand,
  brandController.postDisputeMessage,
);
brandRouter.post(
  "/deals/:dealId/mark-in-progress",
  requireAuth,
  requireBrand,
  brandController.markDealInProgress,
);
brandRouter.post(
  "/deals/:dealId/complete",
  requireAuth,
  requireBrand,
  brandController.completeDeal,
);
brandRouter.post(
  "/deals/:dealId/review",
  requireAuth,
  requireBrand,
  brandController.postDealReview,
);
brandRouter.get("/deals/:dealId", requireAuth, requireBrand, brandController.getDealById);
brandRouter.post(
  "/deals/:dealId/counter",
  requireAuth,
  requireBrand,
  brandController.counterDeal,
);
brandRouter.post(
  "/deals/:dealId/accept",
  requireAuth,
  requireBrand,
  brandController.acceptDeal,
);
brandRouter.post(
  "/deals/:dealId/reject",
  requireAuth,
  requireBrand,
  brandController.rejectDeal,
);
brandRouter.post(
  "/deals/:dealId/withdraw",
  requireAuth,
  requireBrand,
  brandController.withdrawDeal,
);

brandRouter.get(
  "/notifications",
  requireAuth,
  requireBrand,
  brandController.getNotifications,
);
brandRouter.post(
  "/notifications/read-all",
  requireAuth,
  requireBrand,
  brandController.postNotificationsReadAll,
);
brandRouter.post(
  "/notifications/:notificationId/read",
  requireAuth,
  requireBrand,
  brandController.postNotificationRead,
);

/** TEAM MANAGEMENT */
brandRouter.get("/team", requireAuth, requireBrand, brandController.getTeam);
brandRouter.post("/team/invite", requireAuth, requireBrand, requireBrandRole(["OWNER", "ADMIN"]), brandController.inviteMember);
brandRouter.delete("/team/members/:memberId", requireAuth, requireBrand, requireBrandRole(["OWNER", "ADMIN"]), brandController.deleteMember);


/** DEAL WORK APPROVAL (SIMPLIFIED FLOW) */
brandRouter.post(
  "/deals/:dealId/approve-work",
  requireAuth,
  requireBrand,
  requireVerifiedBrand,
  brandController.approveWork,
);
brandRouter.post(
  "/deals/:dealId/request-revision",
  requireAuth,
  requireBrand,
  requireVerifiedBrand,
  brandController.requestWorkRevision,
);

/** DEAL ATTACHMENTS */
brandRouter.post(
  "/deals/:dealId/upload-attachment",
  requireAuth,
  requireBrand,
  uploadSingleMedia,
  brandController.uploadDealAttachment,
);

/** CAMPAIGN MATCHING INFLUENCERS */
brandRouter.get(
  "/campaigns/:campaignId/matching-influencers",
  requireAuth,
  requireBrand,
  brandController.getMatchingInfluencers,
);

/** VERIFICATION */
brandRouter.post("/profile/verify", requireAuth, requireBrand, requireBrandRole(["OWNER", "ADMIN"]), brandController.submitVerification);

