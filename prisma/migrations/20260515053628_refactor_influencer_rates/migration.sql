-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'DELETED');

-- CreateEnum
CREATE TYPE "BrandVerificationStatus" AS ENUM ('UNVERIFIED', 'PENDING_REVIEW', 'VERIFIED', 'REJECTED');

-- CreateEnum
CREATE TYPE "BrandMemberRole" AS ENUM ('OWNER', 'ADMIN', 'MEMBER');

-- CreateEnum
CREATE TYPE "PortfolioSource" AS ENUM ('MANUAL', 'SYNCED');

-- CreateEnum
CREATE TYPE "SocialPlatform" AS ENUM ('INSTAGRAM', 'FACEBOOK', 'YOUTUBE');

-- CreateEnum
CREATE TYPE "InfluencerServiceType" AS ENUM ('SHORT_VIDEO', 'LONG_VIDEO', 'IMAGE_POST', 'STORY_STATUS', 'CAROUSEL', 'LIVE_STREAM');

-- CreateEnum
CREATE TYPE "SocialAccountStatus" AS ENUM ('PENDING', 'CONNECTED', 'EXPIRED', 'REVOKED', 'FAILED');

-- CreateEnum
CREATE TYPE "RateCardMediaType" AS ENUM ('VIDEO', 'IMAGE', 'DOC', 'LINK');

-- CreateEnum
CREATE TYPE "CampaignStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'PAUSED', 'CLOSED');

-- CreateEnum
CREATE TYPE "CampaignInviteStatus" AS ENUM ('SENT', 'VIEWED', 'ACCEPTED', 'DECLINED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "DirectOutreachStatus" AS ENUM ('OPEN', 'REPLIED', 'CLOSED');

-- CreateEnum
CREATE TYPE "DealStatus" AS ENUM ('NEGOTIATING', 'AGREED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'DISPUTED');

-- CreateEnum
CREATE TYPE "DealParticipantRole" AS ENUM ('BRAND', 'INFLUENCER', 'ADMIN');

-- CreateEnum
CREATE TYPE "DealMilestoneStatus" AS ENUM ('PENDING', 'AWAITING_ACCEPTANCE', 'ACTIVE', 'SUBMITTED', 'CHANGES_REQUESTED', 'APPROVED', 'REJECTED', 'PAID', 'CANCELLED');

-- CreateEnum
CREATE TYPE "MilestoneChangeProposalStatus" AS ENUM ('PENDING_INFLUENCER_APPROVAL', 'ACCEPTED', 'REJECTED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "MilestoneSubmissionStatus" AS ENUM ('SUBMITTED', 'CHANGES_REQUESTED', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "PayoutStatus" AS ENUM ('PENDING', 'RELEASED', 'FAILED', 'REVERSED');

-- CreateEnum
CREATE TYPE "DealLedgerEventType" AS ENUM ('BRAND_CHARGED', 'MILESTONE_FUNDED', 'MILESTONE_RELEASED', 'PLATFORM_FEE_CAPTURED', 'REFUND', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "DealDisputeStatus" AS ENUM ('OPEN', 'UNDER_REVIEW', 'RESOLVED', 'CLOSED');

-- CreateTable
CREATE TABLE "Brand" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "industry" TEXT,
    "website" TEXT,
    "bio" TEXT,
    "avatarUrl" TEXT,
    "verificationStatus" "BrandVerificationStatus" NOT NULL DEFAULT 'UNVERIFIED',
    "verificationDocs" JSONB,
    "registrationNumber" TEXT,
    "paymentMethods" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Brand_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BrandMember" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT,
    "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE',
    "role" "BrandMemberRole" NOT NULL DEFAULT 'MEMBER',
    "brandId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BrandMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BrandDealNotificationRead" (
    "id" TEXT NOT NULL,
    "dealId" TEXT NOT NULL,
    "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "brandMemberId" TEXT NOT NULL,

    CONSTRAINT "BrandDealNotificationRead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BrandDealReview" (
    "id" TEXT NOT NULL,
    "dealId" TEXT NOT NULL,
    "influencerUserId" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "brandId" TEXT NOT NULL,
    "brandMemberId" TEXT NOT NULL,

    CONSTRAINT "BrandDealReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InfluencerBrandReview" (
    "id" TEXT NOT NULL,
    "dealId" TEXT NOT NULL,
    "influencerUserId" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "brandId" TEXT NOT NULL,

    CONSTRAINT "InfluencerBrandReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BrandShortlist" (
    "id" TEXT NOT NULL,
    "influencerUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "brandId" TEXT NOT NULL,

    CONSTRAINT "BrandShortlist_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdminUser" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT,
    "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdminUser_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT,
    "lastLoginAt" TIMESTAMP(3),
    "termsAcceptedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE',

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SignupOtp" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "otpHash" TEXT NOT NULL,
    "otpExpiresAt" TIMESTAMP(3) NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SignupOtp_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InfluencerMetricSnapshot" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "totalFollowers" INTEGER,
    "totalMediaCount" INTEGER,
    "weightedEngagementRate" DOUBLE PRECISION,
    "connectedPlatforms" TEXT[],
    "metaFollowers" INTEGER,
    "metaMediaCount" INTEGER,
    "metaAvgLikes" DOUBLE PRECISION,
    "metaAvgComments" DOUBLE PRECISION,
    "metaEngagementRate" DOUBLE PRECISION,
    "ytSubscribers" INTEGER,
    "ytVideoCount" INTEGER,
    "ytTotalViews" TEXT,
    "ytAvgViews" INTEGER,
    "ytAvgLikes" INTEGER,
    "ytAvgComments" INTEGER,
    "ytEngagementRateByViews" DOUBLE PRECISION,
    "ytEngagementRateBySubscribers" DOUBLE PRECISION,
    "ytImpressions" INTEGER,
    "ytImpressionCtr" DOUBLE PRECISION,
    "ytEstMinutesWatched" INTEGER,
    "ytAvgViewDuration" DOUBLE PRECISION,
    "ytAvgViewPercentage" DOUBLE PRECISION,
    "ytShareCount" INTEGER,
    "ytSubscribersGained" INTEGER,
    "ytSubscribersLost" INTEGER,
    "ytTopCountries" JSONB,
    "ytAgeGenderBreakdown" JSONB,
    "lastComputedAt" TIMESTAMP(3) NOT NULL,
    "metaLastSyncAt" TIMESTAMP(3),
    "ytLastSyncAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InfluencerMetricSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InfluencerProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "displayName" TEXT,
    "username" TEXT,
    "bio" TEXT,
    "avatarUrl" TEXT,
    "coverUrl" TEXT,
    "location" TEXT,
    "country" TEXT,
    "primaryLanguage" TEXT,
    "additionalLanguages" TEXT[],
    "categories" TEXT[],
    "niches" TEXT[],
    "followerBucket" TEXT,
    "avgEngagementRate" DOUBLE PRECISION,
    "isVerified" BOOLEAN NOT NULL DEFAULT false,
    "fakeFollowerScore" INTEGER,
    "portfolioCompletionPercent" INTEGER NOT NULL DEFAULT 0,
    "profileCompletionPercent" INTEGER NOT NULL DEFAULT 0,
    "isDiscoverable" BOOLEAN NOT NULL DEFAULT false,
    "onboardingCompleted" BOOLEAN NOT NULL DEFAULT false,
    "onboardingWizardStep" INTEGER NOT NULL DEFAULT 0,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InfluencerProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InfluencerRate" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "platforms" "SocialPlatform"[],
    "serviceType" "InfluencerServiceType" NOT NULL,
    "serviceDescription" TEXT,
    "deliverablesSummary" TEXT,
    "basePriceInr" INTEGER NOT NULL,
    "deliveryDays" INTEGER,
    "revisionsIncluded" INTEGER,
    "customQuoteAllowed" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InfluencerRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RateCardSample" (
    "id" TEXT NOT NULL,
    "influencerRateId" TEXT NOT NULL,
    "mediaType" "RateCardMediaType" NOT NULL,
    "mediaUrl" TEXT NOT NULL,
    "title" TEXT,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RateCardSample_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PortfolioItem" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "externalMediaId" TEXT,
    "url" TEXT NOT NULL,
    "title" TEXT,
    "description" TEXT,
    "thumbnailUrl" TEXT,
    "metricsSnapshot" JSONB,
    "publishedAt" TIMESTAMP(3),
    "source" "PortfolioSource" NOT NULL DEFAULT 'MANUAL',
    "isPinned" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PortfolioItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocialAccount" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "providerAccountId" TEXT,
    "accessToken" TEXT,
    "refreshToken" TEXT,
    "tokenExpiresAt" TIMESTAMP(3),
    "scopes" TEXT[],
    "followersCount" INTEGER,
    "mediaCount" INTEGER,
    "connectedAt" TIMESTAMP(3),
    "lastSyncAt" TIMESTAMP(3),
    "metadata" JSONB,
    "platform" "SocialPlatform" NOT NULL,
    "status" "SocialAccountStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SocialAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MetaAccountDetail" (
    "id" TEXT NOT NULL,
    "socialAccountId" TEXT NOT NULL,
    "fbUserId" TEXT,
    "pageId" TEXT,
    "pageName" TEXT,
    "pageAccessToken" TEXT,
    "instagramAccountId" TEXT,
    "instagramHandle" TEXT,
    "instagramName" TEXT,
    "accountType" TEXT,
    "isBusinessAccount" BOOLEAN NOT NULL DEFAULT false,
    "isCreatorAccount" BOOLEAN NOT NULL DEFAULT false,
    "canReadInsights" BOOLEAN NOT NULL DEFAULT false,
    "latestMedia" JSONB,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MetaAccountDetail_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "YouTubeAccountDetail" (
    "id" TEXT NOT NULL,
    "socialAccountId" TEXT NOT NULL,
    "channelId" TEXT,
    "channelTitle" TEXT,
    "channelCustomUrl" TEXT,
    "channelDescription" TEXT,
    "channelBannerUrl" TEXT,
    "channelCountry" TEXT,
    "channelPublishedAt" TEXT,
    "subscriberCount" INTEGER,
    "videoCount" INTEGER,
    "totalViewCount" TEXT,
    "topicCategories" TEXT[],
    "latestVideos" JSONB,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "YouTubeAccountDetail_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Campaign" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "objective" TEXT,
    "status" "CampaignStatus" NOT NULL DEFAULT 'DRAFT',
    "budgetMin" INTEGER,
    "budgetMax" INTEGER,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "startDate" TIMESTAMP(3),
    "endDate" TIMESTAMP(3),
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "brandId" TEXT NOT NULL,

    CONSTRAINT "Campaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CampaignTargeting" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "platforms" TEXT[],
    "categories" TEXT[],
    "countries" TEXT[],
    "minFollowers" INTEGER,
    "maxFollowers" INTEGER,
    "minEngagementRate" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CampaignTargeting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CampaignDeliverable" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "requirements" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CampaignDeliverable_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CampaignInvite" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "influencerUserId" TEXT NOT NULL,
    "status" "CampaignInviteStatus" NOT NULL DEFAULT 'SENT',
    "message" TEXT,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "respondedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "brandId" TEXT NOT NULL,

    CONSTRAINT "CampaignInvite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DirectOutreach" (
    "id" TEXT NOT NULL,
    "influencerUserId" TEXT NOT NULL,
    "status" "DirectOutreachStatus" NOT NULL DEFAULT 'OPEN',
    "initialMessage" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "brandId" TEXT NOT NULL,

    CONSTRAINT "DirectOutreach_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Deal" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT,
    "campaignInviteId" TEXT,
    "directOutreachId" TEXT,
    "influencerUserId" TEXT NOT NULL,
    "status" "DealStatus" NOT NULL DEFAULT 'NEGOTIATING',
    "agreedAmount" INTEGER,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "platformFeePercent" INTEGER NOT NULL DEFAULT 10,
    "agreedTerms" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "brandId" TEXT NOT NULL,

    CONSTRAINT "Deal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InfluencerDealNotificationRead" (
    "id" TEXT NOT NULL,
    "influencerUserId" TEXT NOT NULL,
    "dealId" TEXT NOT NULL,
    "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InfluencerDealNotificationRead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DealParticipant" (
    "id" TEXT NOT NULL,
    "dealId" TEXT NOT NULL,
    "role" "DealParticipantRole" NOT NULL,
    "influencerUserId" TEXT,
    "adminUserId" TEXT,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "brandMemberId" TEXT,

    CONSTRAINT "DealParticipant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DealMessage" (
    "id" TEXT NOT NULL,
    "dealId" TEXT NOT NULL,
    "senderRole" "DealParticipantRole" NOT NULL,
    "influencerUserId" TEXT,
    "adminUserId" TEXT,
    "body" TEXT NOT NULL,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "brandMemberId" TEXT,

    CONSTRAINT "DealMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DealMilestone" (
    "id" TEXT NOT NULL,
    "dealId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "amount" INTEGER NOT NULL,
    "dueDate" TIMESTAMP(3),
    "status" "DealMilestoneStatus" NOT NULL DEFAULT 'PENDING',
    "sequenceNo" INTEGER NOT NULL,
    "createdByRole" "DealParticipantRole" NOT NULL,
    "proposedByUserId" TEXT,
    "isChangeRequest" BOOLEAN NOT NULL DEFAULT false,
    "parentMilestoneId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DealMilestone_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MilestoneChangeProposal" (
    "id" TEXT NOT NULL,
    "dealId" TEXT NOT NULL,
    "targetMilestoneId" TEXT,
    "proposedByRole" "DealParticipantRole" NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "amount" INTEGER NOT NULL,
    "dueDate" TIMESTAMP(3),
    "status" "MilestoneChangeProposalStatus" NOT NULL DEFAULT 'PENDING_INFLUENCER_APPROVAL',
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MilestoneChangeProposal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MilestoneSubmission" (
    "id" TEXT NOT NULL,
    "milestoneId" TEXT NOT NULL,
    "influencerUserId" TEXT NOT NULL,
    "submissionNo" INTEGER NOT NULL DEFAULT 1,
    "contentUrl" TEXT NOT NULL,
    "notes" TEXT,
    "status" "MilestoneSubmissionStatus" NOT NULL DEFAULT 'SUBMITTED',
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MilestoneSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MilestonePayout" (
    "id" TEXT NOT NULL,
    "milestoneId" TEXT NOT NULL,
    "influencerUserId" TEXT NOT NULL,
    "grossAmount" INTEGER NOT NULL,
    "platformFeeAmount" INTEGER NOT NULL,
    "netInfluencerAmount" INTEGER NOT NULL,
    "status" "PayoutStatus" NOT NULL DEFAULT 'PENDING',
    "releasedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MilestonePayout_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DealEscrowLedger" (
    "id" TEXT NOT NULL,
    "dealId" TEXT NOT NULL,
    "eventType" "DealLedgerEventType" NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "influencerUserId" TEXT,
    "milestoneId" TEXT,
    "note" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "brandId" TEXT,

    CONSTRAINT "DealEscrowLedger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DealDispute" (
    "id" TEXT NOT NULL,
    "dealId" TEXT NOT NULL,
    "raisedByRole" "DealParticipantRole" NOT NULL,
    "raisedByInfluencerId" TEXT,
    "assignedAdminId" TEXT,
    "status" "DealDisputeStatus" NOT NULL DEFAULT 'OPEN',
    "reason" TEXT NOT NULL,
    "evidence" JSONB,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "brandId" TEXT,

    CONSTRAINT "DealDispute_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DisputeMessage" (
    "id" TEXT NOT NULL,
    "disputeId" TEXT NOT NULL,
    "senderRole" "DealParticipantRole" NOT NULL,
    "influencerUserId" TEXT,
    "adminUserId" TEXT,
    "body" TEXT NOT NULL,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "brandMemberId" TEXT,

    CONSTRAINT "DisputeMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DisputeResolution" (
    "id" TEXT NOT NULL,
    "disputeId" TEXT NOT NULL,
    "adminUserId" TEXT NOT NULL,
    "decision" TEXT NOT NULL,
    "settlementAmountBrand" INTEGER,
    "settlementAmountInfluencer" INTEGER,
    "platformFeeAmount" INTEGER,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DisputeResolution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdminActionLog" (
    "id" TEXT NOT NULL,
    "adminUserId" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "details" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdminActionLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BrandMember_email_key" ON "BrandMember"("email");

-- CreateIndex
CREATE INDEX "BrandMember_brandId_idx" ON "BrandMember"("brandId");

-- CreateIndex
CREATE INDEX "BrandDealNotificationRead_brandMemberId_idx" ON "BrandDealNotificationRead"("brandMemberId");

-- CreateIndex
CREATE UNIQUE INDEX "BrandDealNotificationRead_brandMemberId_dealId_key" ON "BrandDealNotificationRead"("brandMemberId", "dealId");

-- CreateIndex
CREATE UNIQUE INDEX "BrandDealReview_dealId_key" ON "BrandDealReview"("dealId");

-- CreateIndex
CREATE INDEX "BrandDealReview_brandId_idx" ON "BrandDealReview"("brandId");

-- CreateIndex
CREATE INDEX "BrandDealReview_influencerUserId_idx" ON "BrandDealReview"("influencerUserId");

-- CreateIndex
CREATE UNIQUE INDEX "InfluencerBrandReview_dealId_key" ON "InfluencerBrandReview"("dealId");

-- CreateIndex
CREATE INDEX "InfluencerBrandReview_brandId_idx" ON "InfluencerBrandReview"("brandId");

-- CreateIndex
CREATE INDEX "InfluencerBrandReview_influencerUserId_idx" ON "InfluencerBrandReview"("influencerUserId");

-- CreateIndex
CREATE INDEX "BrandShortlist_brandId_idx" ON "BrandShortlist"("brandId");

-- CreateIndex
CREATE INDEX "BrandShortlist_influencerUserId_idx" ON "BrandShortlist"("influencerUserId");

-- CreateIndex
CREATE UNIQUE INDEX "BrandShortlist_brandId_influencerUserId_key" ON "BrandShortlist"("brandId", "influencerUserId");

-- CreateIndex
CREATE UNIQUE INDEX "AdminUser_email_key" ON "AdminUser"("email");

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "User_status_idx" ON "User"("status");

-- CreateIndex
CREATE UNIQUE INDEX "SignupOtp_email_key" ON "SignupOtp"("email");

-- CreateIndex
CREATE UNIQUE INDEX "InfluencerMetricSnapshot_userId_key" ON "InfluencerMetricSnapshot"("userId");

-- CreateIndex
CREATE INDEX "InfluencerMetricSnapshot_weightedEngagementRate_idx" ON "InfluencerMetricSnapshot"("weightedEngagementRate");

-- CreateIndex
CREATE INDEX "InfluencerMetricSnapshot_totalFollowers_idx" ON "InfluencerMetricSnapshot"("totalFollowers");

-- CreateIndex
CREATE UNIQUE INDEX "InfluencerProfile_userId_key" ON "InfluencerProfile"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "InfluencerProfile_username_key" ON "InfluencerProfile"("username");

-- CreateIndex
CREATE INDEX "InfluencerRate_userId_idx" ON "InfluencerRate"("userId");

-- CreateIndex
CREATE INDEX "RateCardSample_influencerRateId_mediaType_idx" ON "RateCardSample"("influencerRateId", "mediaType");

-- CreateIndex
CREATE INDEX "PortfolioItem_userId_platform_idx" ON "PortfolioItem"("userId", "platform");

-- CreateIndex
CREATE INDEX "PortfolioItem_userId_source_idx" ON "PortfolioItem"("userId", "source");

-- CreateIndex
CREATE INDEX "SocialAccount_userId_status_idx" ON "SocialAccount"("userId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "SocialAccount_userId_platform_key" ON "SocialAccount"("userId", "platform");

-- CreateIndex
CREATE UNIQUE INDEX "MetaAccountDetail_socialAccountId_key" ON "MetaAccountDetail"("socialAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "YouTubeAccountDetail_socialAccountId_key" ON "YouTubeAccountDetail"("socialAccountId");

-- CreateIndex
CREATE INDEX "Campaign_brandId_status_idx" ON "Campaign"("brandId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "CampaignTargeting_campaignId_key" ON "CampaignTargeting"("campaignId");

-- CreateIndex
CREATE INDEX "CampaignDeliverable_campaignId_platform_idx" ON "CampaignDeliverable"("campaignId", "platform");

-- CreateIndex
CREATE INDEX "CampaignInvite_brandId_status_idx" ON "CampaignInvite"("brandId", "status");

-- CreateIndex
CREATE INDEX "CampaignInvite_influencerUserId_status_idx" ON "CampaignInvite"("influencerUserId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "CampaignInvite_campaignId_influencerUserId_key" ON "CampaignInvite"("campaignId", "influencerUserId");

-- CreateIndex
CREATE INDEX "DirectOutreach_brandId_status_idx" ON "DirectOutreach"("brandId", "status");

-- CreateIndex
CREATE INDEX "DirectOutreach_influencerUserId_status_idx" ON "DirectOutreach"("influencerUserId", "status");

-- CreateIndex
CREATE INDEX "Deal_brandId_status_idx" ON "Deal"("brandId", "status");

-- CreateIndex
CREATE INDEX "Deal_influencerUserId_status_idx" ON "Deal"("influencerUserId", "status");

-- CreateIndex
CREATE INDEX "InfluencerDealNotificationRead_influencerUserId_idx" ON "InfluencerDealNotificationRead"("influencerUserId");

-- CreateIndex
CREATE UNIQUE INDEX "InfluencerDealNotificationRead_influencerUserId_dealId_key" ON "InfluencerDealNotificationRead"("influencerUserId", "dealId");

-- CreateIndex
CREATE INDEX "DealParticipant_dealId_role_idx" ON "DealParticipant"("dealId", "role");

-- CreateIndex
CREATE INDEX "DealMessage_dealId_createdAt_idx" ON "DealMessage"("dealId", "createdAt");

-- CreateIndex
CREATE INDEX "DealMilestone_dealId_sequenceNo_idx" ON "DealMilestone"("dealId", "sequenceNo");

-- CreateIndex
CREATE INDEX "DealMilestone_dealId_status_idx" ON "DealMilestone"("dealId", "status");

-- CreateIndex
CREATE INDEX "MilestoneChangeProposal_dealId_status_idx" ON "MilestoneChangeProposal"("dealId", "status");

-- CreateIndex
CREATE INDEX "MilestoneSubmission_milestoneId_submittedAt_idx" ON "MilestoneSubmission"("milestoneId", "submittedAt");

-- CreateIndex
CREATE UNIQUE INDEX "MilestonePayout_milestoneId_key" ON "MilestonePayout"("milestoneId");

-- CreateIndex
CREATE INDEX "DealEscrowLedger_dealId_createdAt_idx" ON "DealEscrowLedger"("dealId", "createdAt");

-- CreateIndex
CREATE INDEX "DealEscrowLedger_eventType_idx" ON "DealEscrowLedger"("eventType");

-- CreateIndex
CREATE INDEX "DealDispute_dealId_status_idx" ON "DealDispute"("dealId", "status");

-- CreateIndex
CREATE INDEX "DisputeMessage_disputeId_createdAt_idx" ON "DisputeMessage"("disputeId", "createdAt");

-- CreateIndex
CREATE INDEX "AdminActionLog_entityType_entityId_idx" ON "AdminActionLog"("entityType", "entityId");

-- AddForeignKey
ALTER TABLE "BrandMember" ADD CONSTRAINT "BrandMember_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BrandDealNotificationRead" ADD CONSTRAINT "BrandDealNotificationRead_brandMemberId_fkey" FOREIGN KEY ("brandMemberId") REFERENCES "BrandMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BrandDealNotificationRead" ADD CONSTRAINT "BrandDealNotificationRead_dealId_fkey" FOREIGN KEY ("dealId") REFERENCES "Deal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BrandDealReview" ADD CONSTRAINT "BrandDealReview_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BrandDealReview" ADD CONSTRAINT "BrandDealReview_brandMemberId_fkey" FOREIGN KEY ("brandMemberId") REFERENCES "BrandMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BrandDealReview" ADD CONSTRAINT "BrandDealReview_dealId_fkey" FOREIGN KEY ("dealId") REFERENCES "Deal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BrandDealReview" ADD CONSTRAINT "BrandDealReview_influencerUserId_fkey" FOREIGN KEY ("influencerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InfluencerBrandReview" ADD CONSTRAINT "InfluencerBrandReview_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InfluencerBrandReview" ADD CONSTRAINT "InfluencerBrandReview_dealId_fkey" FOREIGN KEY ("dealId") REFERENCES "Deal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InfluencerBrandReview" ADD CONSTRAINT "InfluencerBrandReview_influencerUserId_fkey" FOREIGN KEY ("influencerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BrandShortlist" ADD CONSTRAINT "BrandShortlist_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BrandShortlist" ADD CONSTRAINT "BrandShortlist_influencerUserId_fkey" FOREIGN KEY ("influencerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InfluencerMetricSnapshot" ADD CONSTRAINT "InfluencerMetricSnapshot_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InfluencerProfile" ADD CONSTRAINT "InfluencerProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InfluencerRate" ADD CONSTRAINT "InfluencerRate_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RateCardSample" ADD CONSTRAINT "RateCardSample_influencerRateId_fkey" FOREIGN KEY ("influencerRateId") REFERENCES "InfluencerRate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortfolioItem" ADD CONSTRAINT "PortfolioItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialAccount" ADD CONSTRAINT "SocialAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MetaAccountDetail" ADD CONSTRAINT "MetaAccountDetail_socialAccountId_fkey" FOREIGN KEY ("socialAccountId") REFERENCES "SocialAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "YouTubeAccountDetail" ADD CONSTRAINT "YouTubeAccountDetail_socialAccountId_fkey" FOREIGN KEY ("socialAccountId") REFERENCES "SocialAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignTargeting" ADD CONSTRAINT "CampaignTargeting_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignDeliverable" ADD CONSTRAINT "CampaignDeliverable_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignInvite" ADD CONSTRAINT "CampaignInvite_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignInvite" ADD CONSTRAINT "CampaignInvite_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignInvite" ADD CONSTRAINT "CampaignInvite_influencerUserId_fkey" FOREIGN KEY ("influencerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DirectOutreach" ADD CONSTRAINT "DirectOutreach_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DirectOutreach" ADD CONSTRAINT "DirectOutreach_influencerUserId_fkey" FOREIGN KEY ("influencerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deal" ADD CONSTRAINT "Deal_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deal" ADD CONSTRAINT "Deal_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deal" ADD CONSTRAINT "Deal_campaignInviteId_fkey" FOREIGN KEY ("campaignInviteId") REFERENCES "CampaignInvite"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deal" ADD CONSTRAINT "Deal_directOutreachId_fkey" FOREIGN KEY ("directOutreachId") REFERENCES "DirectOutreach"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deal" ADD CONSTRAINT "Deal_influencerUserId_fkey" FOREIGN KEY ("influencerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InfluencerDealNotificationRead" ADD CONSTRAINT "InfluencerDealNotificationRead_dealId_fkey" FOREIGN KEY ("dealId") REFERENCES "Deal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InfluencerDealNotificationRead" ADD CONSTRAINT "InfluencerDealNotificationRead_influencerUserId_fkey" FOREIGN KEY ("influencerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealParticipant" ADD CONSTRAINT "DealParticipant_adminUserId_fkey" FOREIGN KEY ("adminUserId") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealParticipant" ADD CONSTRAINT "DealParticipant_brandMemberId_fkey" FOREIGN KEY ("brandMemberId") REFERENCES "BrandMember"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealParticipant" ADD CONSTRAINT "DealParticipant_dealId_fkey" FOREIGN KEY ("dealId") REFERENCES "Deal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealParticipant" ADD CONSTRAINT "DealParticipant_influencerUserId_fkey" FOREIGN KEY ("influencerUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealMessage" ADD CONSTRAINT "DealMessage_adminUserId_fkey" FOREIGN KEY ("adminUserId") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealMessage" ADD CONSTRAINT "DealMessage_brandMemberId_fkey" FOREIGN KEY ("brandMemberId") REFERENCES "BrandMember"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealMessage" ADD CONSTRAINT "DealMessage_dealId_fkey" FOREIGN KEY ("dealId") REFERENCES "Deal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealMessage" ADD CONSTRAINT "DealMessage_influencerUserId_fkey" FOREIGN KEY ("influencerUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealMilestone" ADD CONSTRAINT "DealMilestone_dealId_fkey" FOREIGN KEY ("dealId") REFERENCES "Deal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealMilestone" ADD CONSTRAINT "DealMilestone_parentMilestoneId_fkey" FOREIGN KEY ("parentMilestoneId") REFERENCES "DealMilestone"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealMilestone" ADD CONSTRAINT "DealMilestone_proposedByUserId_fkey" FOREIGN KEY ("proposedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MilestoneChangeProposal" ADD CONSTRAINT "MilestoneChangeProposal_dealId_fkey" FOREIGN KEY ("dealId") REFERENCES "Deal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MilestoneChangeProposal" ADD CONSTRAINT "MilestoneChangeProposal_targetMilestoneId_fkey" FOREIGN KEY ("targetMilestoneId") REFERENCES "DealMilestone"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MilestoneSubmission" ADD CONSTRAINT "MilestoneSubmission_influencerUserId_fkey" FOREIGN KEY ("influencerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MilestoneSubmission" ADD CONSTRAINT "MilestoneSubmission_milestoneId_fkey" FOREIGN KEY ("milestoneId") REFERENCES "DealMilestone"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MilestonePayout" ADD CONSTRAINT "MilestonePayout_influencerUserId_fkey" FOREIGN KEY ("influencerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MilestonePayout" ADD CONSTRAINT "MilestonePayout_milestoneId_fkey" FOREIGN KEY ("milestoneId") REFERENCES "DealMilestone"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealEscrowLedger" ADD CONSTRAINT "DealEscrowLedger_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealEscrowLedger" ADD CONSTRAINT "DealEscrowLedger_dealId_fkey" FOREIGN KEY ("dealId") REFERENCES "Deal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealEscrowLedger" ADD CONSTRAINT "DealEscrowLedger_influencerUserId_fkey" FOREIGN KEY ("influencerUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealEscrowLedger" ADD CONSTRAINT "DealEscrowLedger_milestoneId_fkey" FOREIGN KEY ("milestoneId") REFERENCES "DealMilestone"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealDispute" ADD CONSTRAINT "DealDispute_assignedAdminId_fkey" FOREIGN KEY ("assignedAdminId") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealDispute" ADD CONSTRAINT "DealDispute_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealDispute" ADD CONSTRAINT "DealDispute_dealId_fkey" FOREIGN KEY ("dealId") REFERENCES "Deal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealDispute" ADD CONSTRAINT "DealDispute_raisedByInfluencerId_fkey" FOREIGN KEY ("raisedByInfluencerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DisputeMessage" ADD CONSTRAINT "DisputeMessage_adminUserId_fkey" FOREIGN KEY ("adminUserId") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DisputeMessage" ADD CONSTRAINT "DisputeMessage_brandMemberId_fkey" FOREIGN KEY ("brandMemberId") REFERENCES "BrandMember"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DisputeMessage" ADD CONSTRAINT "DisputeMessage_disputeId_fkey" FOREIGN KEY ("disputeId") REFERENCES "DealDispute"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DisputeMessage" ADD CONSTRAINT "DisputeMessage_influencerUserId_fkey" FOREIGN KEY ("influencerUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DisputeResolution" ADD CONSTRAINT "DisputeResolution_adminUserId_fkey" FOREIGN KEY ("adminUserId") REFERENCES "AdminUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DisputeResolution" ADD CONSTRAINT "DisputeResolution_disputeId_fkey" FOREIGN KEY ("disputeId") REFERENCES "DealDispute"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdminActionLog" ADD CONSTRAINT "AdminActionLog_adminUserId_fkey" FOREIGN KEY ("adminUserId") REFERENCES "AdminUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;
