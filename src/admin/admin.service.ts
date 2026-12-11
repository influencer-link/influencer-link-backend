import bcrypt from "bcrypt";
import { getPrisma } from "../utils/prisma.js";
import { createAdminNotifications } from "../utils/admin-notifications.js";
import { addAdminDisputeMessage } from "../disputes/dispute-message.service.js";

export async function findAdminByEmail(email: string) {
  const prisma = await getPrisma();
  return prisma.adminUser.findUnique({
    where: { email: email.toLowerCase().trim() },
  });
}

export async function getAdminOverview() {
  const prisma = await getPrisma();
  
  const sixMonthsAgo = new Date();
  sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 5);
  sixMonthsAgo.setDate(1);
  sixMonthsAgo.setHours(0, 0, 0, 0);

  const [totalBrands, totalInfluencers, totalDeals, totalCampaigns, pendingVerifications, recentUsers] =
    await Promise.all([
      prisma.brand.count(),
      prisma.user.count({ where: { influencerProfile: { isNot: null } } }),
      prisma.deal.count(),
      prisma.campaign.count(),
      prisma.brand.count({ where: { verificationStatus: "PENDING_REVIEW" } }),
      prisma.user.findMany({
        where: { createdAt: { gte: sixMonthsAgo } },
        select: { createdAt: true },
      }),
    ]);

  const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  // Build last-6-months slots keyed by "YYYY-MM" to avoid cross-year collisions
  const now = new Date();
  const slotMap = new Map<string, { name: string; total: number }>();
  const growthData: { name: string; total: number }[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const slot = { name: monthNames[d.getMonth()] ?? "?", total: 0 };
    slotMap.set(key, slot);
    growthData.push(slot);
  }

  // Aggregate users into the correct slot
  recentUsers.forEach(u => {
    const key = `${u.createdAt.getFullYear()}-${String(u.createdAt.getMonth() + 1).padStart(2, "0")}`;
    const slot = slotMap.get(key);
    if (slot) slot.total += 1;
  });

  return {
    totalBrands,
    totalInfluencers,
    totalDeals,
    totalCampaigns,
    pendingVerifications,
    growthData,
  };
}

export async function listPendingVerifications() {
  const prisma = await getPrisma();
  return prisma.brand.findMany({
    where: { verificationStatus: "PENDING_REVIEW" },
    select: {
      id: true,
      name: true,
      industry: true,
      website: true,
      bio: true,
      avatarUrl: true,
      registrationNumber: true,
      verificationDocs: true,
      createdAt: true,
    },
    orderBy: { createdAt: "asc" },
  });
}

export async function updateBrandVerificationStatus(
  brandId: string,
  status: "VERIFIED" | "REJECTED",
) {
  const prisma = await getPrisma();
  return prisma.brand.update({
    where: { id: brandId },
    data: {
      verificationStatus: status,
    },
  });
}

// Influencer Management
export async function listInfluencers(page: number, limit: number, q?: string) {
  const prisma = await getPrisma();
  const skip = (page - 1) * limit;
  const where = q
    ? {
        influencerProfile: { isNot: null },
        OR: [
          { email: { contains: q, mode: "insensitive" as const } },
          { influencerProfile: { displayName: { contains: q, mode: "insensitive" as const } } },
          { influencerProfile: { username: { contains: q, mode: "insensitive" as const } } },
        ],
      }
    : { influencerProfile: { isNot: null } };

  const [users, total] = await Promise.all([
    prisma.user.findMany({
      where,
      skip,
      take: limit,
      select: {
        id: true,
        email: true,
        status: true,
        createdAt: true,
        influencerProfile: {
          select: {
            displayName: true,
            username: true,
            categories: true,
            country: true,
            isVerified: true,
            onboardingCompleted: true,
            avgEngagementRate: true,
          },
        },
        influencerMetricSnapshot: {
          select: {
            totalFollowers: true,
            weightedEngagementRate: true,
            connectedPlatforms: true,
            lastComputedAt: true,
          },
        },
        socialAccounts: {
          where: { status: "CONNECTED" },
          select: { platform: true, followersCount: true, lastSyncAt: true },
        },
      },
      orderBy: { createdAt: "desc" },
    }),
    prisma.user.count({ where }),
  ]);

  return { users, total, page, limit };
}

// Safe social account select — excludes access/refresh tokens and scopes
const safeMetaDetailSelect = {
  id: true,
  fbUserId: true,
  pageId: true,
  pageName: true,
  instagramAccountId: true,
  instagramHandle: true,
  instagramName: true,
  accountType: true,
  isBusinessAccount: true,
  isCreatorAccount: true,
  canReadInsights: true,
  latestMedia: true,
  createdAt: true,
  updatedAt: true,
} as const;

const safeYouTubeDetailSelect = {
  id: true,
  channelId: true,
  channelTitle: true,
  channelCustomUrl: true,
  channelDescription: true,
  channelBannerUrl: true,
  channelCountry: true,
  channelPublishedAt: true,
  subscriberCount: true,
  videoCount: true,
  totalViewCount: true,
  topicCategories: true,
  latestVideos: true,
  createdAt: true,
  updatedAt: true,
} as const;

const safeSocialAccountSelect = {
  id: true,
  platform: true,
  status: true,
  followersCount: true,
  mediaCount: true,
  connectedAt: true,
  lastSyncAt: true,
  createdAt: true,
  updatedAt: true,
  metaDetail: { select: safeMetaDetailSelect },
  youtubeDetail: { select: safeYouTubeDetailSelect },
} as const;

export async function getInfluencerById(userId: string) {
  const prisma = await getPrisma();
  return prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      status: true,
      createdAt: true,
      updatedAt: true,
      lastLoginAt: true,
      influencerProfile: true,
      influencerMetricSnapshot: true,
      socialAccounts: { select: safeSocialAccountSelect },
      portfolioItems: {
        orderBy: [{ isPinned: "desc" }, { publishedAt: "desc" }],
      },
      influencerRates: {
        include: { samples: true },
        orderBy: { createdAt: "asc" },
      },
      _count: {
        select: {
          deals: true,
          portfolioItems: true,
          influencerRates: true,
          disputesRaised: true,
          brandShortlists: true,
        },
      },
      deals: {
        take: 10,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          status: true,
          agreedAmount: true,
          currency: true,
          createdAt: true,
          brand: { select: { id: true, name: true, avatarUrl: true } },
          campaign: { select: { id: true, title: true } },
        },
      },
    },
  });
}

// User (Influencer) Management
export async function listUsers(page: number, limit: number, q?: string) {
  const prisma = await getPrisma();
  const skip = (page - 1) * limit;
  const where = q
    ? {
        OR: [
          { email: { contains: q, mode: "insensitive" as const } },
          { influencerProfile: { displayName: { contains: q, mode: "insensitive" as const } } },
        ],
      }
    : {};
  const [users, total] = await Promise.all([
    prisma.user.findMany({
      where,
      skip,
      take: limit,
      include: { influencerProfile: true },
      orderBy: { createdAt: "desc" },
    }),
    prisma.user.count({ where }),
  ]);
  return { users, total, page, limit };
}

export async function getUserById(userId: string) {
  const prisma = await getPrisma();
  return prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      status: true,
      createdAt: true,
      updatedAt: true,
      lastLoginAt: true,
      influencerProfile: true,
      influencerMetricSnapshot: true,
      socialAccounts: { select: safeSocialAccountSelect },
      portfolioItems: {
        orderBy: [{ isPinned: "desc" }, { publishedAt: "desc" }],
      },
      influencerRates: {
        include: { samples: true },
        orderBy: { createdAt: "asc" },
      },
      _count: {
        select: {
          deals: true,
          portfolioItems: true,
          influencerRates: true,
          disputesRaised: true,
          brandShortlists: true,
        },
      },
      deals: {
        take: 10,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          status: true,
          agreedAmount: true,
          currency: true,
          createdAt: true,
          brand: { select: { id: true, name: true } },
          campaign: { select: { id: true, title: true } },
        },
      },
    },
  });
}

export async function updateUserStatus(userId: string, status: "ACTIVE" | "SUSPENDED" | "DELETED") {
  const prisma = await getPrisma();
  if (status === "DELETED") {
    return prisma.user.update({
      where: { id: userId },
      data: {
        status: "DELETED",
        email: `deleted+${userId}@influencehub.local`,
        passwordHash: null,
      },
    });
  }
  return prisma.user.update({
    where: { id: userId },
    data: { status },
  });
}

// Brand Management
export async function listBrands(page: number, limit: number, q?: string, verificationStatus?: string) {
  const prisma = await getPrisma();
  const skip = (page - 1) * limit;
  const where: Record<string, unknown> = {};
  if (q) where.name = { contains: q, mode: "insensitive" };
  if (verificationStatus) where.verificationStatus = verificationStatus;
  const [brands, total] = await Promise.all([
    prisma.brand.findMany({
      where,
      skip,
      take: limit,
      include: { members: true },
      orderBy: { createdAt: "desc" },
    }),
    prisma.brand.count({ where }),
  ]);
  return { brands, total, page, limit };
}

export async function getBrandById(brandId: string) {
  const prisma = await getPrisma();
  return prisma.brand.findUnique({
    where: { id: brandId },
    include: {
      members: {
        orderBy: { createdAt: "asc" },
      },
      campaigns: {
        include: {
          targeting: true,
          _count: { select: { deals: true, invites: true } },
        },
        orderBy: { createdAt: "desc" },
      },
      deals: {
        take: 10,
        orderBy: { createdAt: "desc" },
        include: {
          influencerUser: {
            select: {
              id: true,
              email: true,
              influencerProfile: { select: { displayName: true, username: true, avatarUrl: true } },
            },
          },
          campaign: { select: { id: true, title: true } },
        },
      },
      disputes: {
        take: 10,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          status: true,
          reason: true,
          openedAt: true,
          dealId: true,
          raisedByRole: true,
        },
      },
      _count: {
        select: {
          deals: true,
          campaigns: true,
          disputes: true,
          members: true,
          shortlists: true,
        },
      },
    },
  });
}

export async function updateBrandMemberStatus(memberId: string, status: "ACTIVE" | "SUSPENDED" | "DELETED") {
  const prisma = await getPrisma();
  return prisma.brandMember.update({
    where: { id: memberId },
    data: { status },
  });
}

// Campaign Management
export async function listCampaigns(page: number, limit: number, q?: string, status?: string) {
  const prisma = await getPrisma();
  const skip = (page - 1) * limit;
  const where: Record<string, unknown> = {};
  if (q) where.title = { contains: q, mode: "insensitive" };
  if (status) where.status = status;
  const [campaigns, total] = await Promise.all([
    prisma.campaign.findMany({
      where,
      skip,
      take: limit,
      include: { brand: true },
      orderBy: { createdAt: "desc" },
    }),
    prisma.campaign.count({ where }),
  ]);
  return { campaigns, total, page, limit };
}

export async function getCampaignById(campaignId: string) {
  const prisma = await getPrisma();
  return prisma.campaign.findUnique({
    where: { id: campaignId },
    include: {
      brand: true,
      targeting: true,
    },
  });
}

export async function updateCampaignStatus(campaignId: string, status: "DRAFT" | "PUBLISHED" | "PAUSED" | "CLOSED") {
  const prisma = await getPrisma();
  return prisma.campaign.update({
    where: { id: campaignId },
    data: { status },
  });
}

// Deal Management
export async function listDeals(page: number, limit: number, status?: string) {
  const prisma = await getPrisma();
  const skip = (page - 1) * limit;
  const where: Record<string, unknown> = {};
  if (status) where.status = status;
  const [deals, total] = await Promise.all([
    prisma.deal.findMany({
      where,
      skip,
      take: limit,
      include: { brand: true, influencerUser: { include: { influencerProfile: true } } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.deal.count({ where }),
  ]);
  return { deals, total, page, limit };
}

export async function getDealById(dealId: string) {
  const prisma = await getPrisma();
  return prisma.deal.findUnique({
    where: { id: dealId },
    include: {
      brand: true,
      influencerUser: true,
      participants: true,
    },
  });
}

// Force-cancel a deal (admin override for stuck deals)
export async function forceCancelDeal(dealId: string, adminUserId: string, reason: string) {
  const prisma = await getPrisma();
  return prisma.$transaction(async (tx) => {
    const deal = await tx.deal.findUnique({ where: { id: dealId } });
    if (!deal) return null;
    if (deal.status === "COMPLETED" || deal.status === "CANCELLED") {
      return { error: "already_terminal" as const, deal };
    }
    const updated = await tx.deal.update({
      where: { id: dealId },
      data: { status: "CANCELLED" },
    });
    await tx.dealMessage.create({
      data: {
        dealId,
        adminUserId,
        senderRole: "ADMIN",
        isSystem: true,
        body: `Deal force-cancelled by admin. Reason: ${reason}`,
      },
    });
    return { deal: updated };
  });
}

// Dispute Management
export async function listDisputes(page: number, limit: number, status?: string) {
  const prisma = await getPrisma();
  const skip = (page - 1) * limit;
  const where: Record<string, unknown> = {};
  if (status) where.status = status;
  const [disputes, total] = await Promise.all([
    prisma.dealDispute.findMany({
      where,
      skip,
      take: limit,
      include: {
        deal: {
          include: {
            brand: { select: { id: true, name: true } },
            influencerUser: {
              select: {
                id: true,
                email: true,
                influencerProfile: { select: { displayName: true } },
              },
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    }),
    prisma.dealDispute.count({ where }),
  ]);
  return { disputes, total, page, limit };
}

export async function getDisputeById(disputeId: string) {
  const prisma = await getPrisma();
  return prisma.dealDispute.findUnique({
    where: { id: disputeId },
    include: {
      deal: {
        include: {
          brand: { select: { id: true, name: true } },
          influencerUser: {
            select: {
              id: true,
              email: true,
              influencerProfile: { select: { displayName: true } },
            },
          },
          campaign: {
            select: { id: true, title: true, startDate: true, endDate: true },
          },
          messages: {
            orderBy: { createdAt: "asc" },
            include: {
              adminUser: { select: { id: true, email: true } },
              brandMember: { select: { id: true, email: true } },
              influencerUser: {
                select: {
                  id: true,
                  email: true,
                  influencerProfile: { select: { displayName: true } },
                },
              },
            },
          },
          payout: true,
        },
      },
      resolutions: {
        orderBy: { createdAt: "desc" },
        include: { adminUser: { select: { id: true, email: true } } },
      },
    },
  });
}

export async function updateDisputeStatus(
  disputeId: string,
  status: "UNDER_REVIEW",
) {
  const prisma = await getPrisma();
  const updated = await prisma.dealDispute.updateMany({
    where: { id: disputeId, status: "OPEN" },
    data: { status },
  });
  if (updated.count > 0) {
    return prisma.dealDispute.findUnique({ where: { id: disputeId } });
  }

  const existing = await prisma.dealDispute.findUnique({
    where: { id: disputeId },
    select: { id: true, status: true },
  });
  if (!existing) return null;
  if (existing.status === status) return existing;
  return { error: "dispute_closed" as const };
}

export async function listDisputeMessages(disputeId: string) {
  const prisma = await getPrisma();
  return prisma.disputeMessage.findMany({
    where: { disputeId },
    include: {
      adminUser: { select: { id: true, email: true } },
      brandMember: { select: { id: true, email: true } },
      influencerUser: { select: { id: true, email: true, influencerProfile: { select: { displayName: true } } } },
    },
    orderBy: { createdAt: "asc" },
  });
}

export async function addDisputeMessage(
  disputeId: string,
  adminUserId: string,
  content: string,
  audience: "BRAND" | "INFLUENCER" | "BOTH",
  kind: "MESSAGE" | "EVIDENCE_REQUEST",
) {
  return addAdminDisputeMessage(disputeId, adminUserId, content, audience, kind);
}

export async function resolveDispute(
  disputeId: string,
  adminUserId: string,
  decision: string,
  settlementAmountBrand?: number,
  settlementAmountInfluencer?: number,
  platformFeeAmount?: number,
  notes?: string
) {
  const prisma = await getPrisma();

  return prisma.$transaction(async (tx) => {
    const existing = await tx.dealDispute.findUnique({
      where: { id: disputeId },
      select: { id: true, dealId: true, status: true },
    });
    if (!existing) return null;
    if (existing.status === "RESOLVED" || existing.status === "CLOSED") {
      return { error: "dispute_closed" as const };
    }

    const now = new Date();
    const updated = await tx.dealDispute.updateMany({
      where: {
        id: disputeId,
        status: { in: ["OPEN", "UNDER_REVIEW"] },
      },
      data: { status: "RESOLVED", resolvedAt: now },
    });
    if (updated.count === 0) return { error: "dispute_closed" as const };

    const resolution = await tx.disputeResolution.create({
      data: {
        disputeId,
        adminUserId,
        decision,
        settlementAmountBrand: settlementAmountBrand ?? null,
        settlementAmountInfluencer: settlementAmountInfluencer ?? null,
        platformFeeAmount: platformFeeAmount ?? null,
        notes: notes ?? null,
      },
    });

    const dispute = await tx.dealDispute.findUniqueOrThrow({
      where: { id: disputeId },
    });
    await tx.dealMessage.create({
      data: {
        dealId: existing.dealId,
        adminUserId,
        senderRole: "ADMIN",
        isSystem: true,
        body: `Dispute resolved.\n\n${decision}`,
        metadata: { kind: "dispute_resolution", disputeId },
      },
    });
    await tx.deal.update({
      where: { id: existing.dealId },
      data: { updatedAt: now },
    });
    await Promise.all([
      tx.brandDealNotificationRead.deleteMany({
        where: { dealId: existing.dealId },
      }),
      tx.influencerDealNotificationRead.deleteMany({
        where: { dealId: existing.dealId },
      }),
    ]);

    return { dispute, resolution };
  });
}

export async function createAdminUser(email: string, password: string) {
  const prisma = await getPrisma();
  const existing = await prisma.adminUser.findUnique({ where: { email: email.toLowerCase().trim() } });
  if (existing) throw new Error("An admin account with this email already exists.");
  const passwordHash = await bcrypt.hash(password, 12);
  return prisma.adminUser.create({
    data: { email: email.toLowerCase().trim(), passwordHash, status: "ACTIVE" },
  });
}

// Action Logs
export async function listActionLogs(page: number, limit: number, adminUserId?: string, entityType?: string) {
  const prisma = await getPrisma();
  const skip = (page - 1) * limit;
  const where = {
    ...(adminUserId ? { adminUserId } : {}),
    ...(entityType ? { entityType } : {}),
  };
  const [logs, total] = await Promise.all([
    prisma.adminActionLog.findMany({
      where,
      skip,
      take: limit,
      include: { adminUser: { select: { id: true, email: true } } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.adminActionLog.count({ where }),
  ]);
  return { logs, total, page, limit };
}

// Admin Action Logger
export async function logAdminAction(adminUserId: string, entityType: string, entityId: string, action: string, details?: any) {
  const prisma = await getPrisma();
  return prisma.$transaction(async (tx) => {
    const log = await tx.adminActionLog.create({
      data: {
        adminUserId,
        entityType,
        entityId,
        action,
        details,
      },
    });

    if (entityType !== "ADMIN_USER") {
      const actionLabel = action.toLowerCase().replaceAll("_", " ");
      const href =
        entityType === "DISPUTE"
          ? `/disputes/${entityId}`
          : entityType === "DEAL"
            ? `/deals/${entityId}`
            : entityType === "BRAND"
              ? `/brands/${entityId}`
              : entityType === "CAMPAIGN"
                ? `/campaigns/${entityId}`
                : entityType === "USER"
                  ? `/users/${entityId}`
                  : entityType === "INFLUENCER"
                  ? `/influencers/${entityId}`
                  : "/logs";

      await createAdminNotifications(
        tx,
        {
          type: "ADMIN_ACTION",
          title: `Admin action: ${actionLabel}`,
          message: `An administrator performed ${actionLabel} on ${entityType.toLowerCase()} ${entityId}.`,
          href,
          entityType,
          entityId,
        },
        adminUserId,
      );
    }

    return log;
  });
}

export async function listAdminNotifications(
  adminUserId: string,
  page: number,
  limit: number,
) {
  const prisma = await getPrisma();
  const skip = (page - 1) * limit;
  const where = { adminUserId };
  const unreadWhere = { adminUserId, readAt: null };
  const [notifications, total, unreadCount] = await Promise.all([
    prisma.adminNotification.findMany({
      where,
      skip,
      take: limit,
      orderBy: { createdAt: "desc" },
    }),
    prisma.adminNotification.count({ where }),
    prisma.adminNotification.count({ where: unreadWhere }),
  ]);
  return { notifications, total, unreadCount, page, limit };
}

export async function markAdminNotificationRead(
  adminUserId: string,
  notificationId: string,
) {
  const prisma = await getPrisma();
  await prisma.adminNotification.updateMany({
    where: { id: notificationId, adminUserId, readAt: null },
    data: { readAt: new Date() },
  });
  return prisma.adminNotification.findFirst({
    where: { id: notificationId, adminUserId },
  });
}

export async function markAllAdminNotificationsRead(adminUserId: string) {
  const prisma = await getPrisma();
  const result = await prisma.adminNotification.updateMany({
    where: { adminUserId, readAt: null },
    data: { readAt: new Date() },
  });
  return { updatedCount: result.count };
}
