import { Prisma } from "@prisma/client";
import type { DealStatus } from "@prisma/client";
import { getPrisma } from "../utils/prisma.js";
import { createAdminNotifications } from "../utils/admin-notifications.js";
import { isDisputeMessageVisibleTo } from "../disputes/dispute-message.service.js";

function isMissingInfluencerNotificationReadTable(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (error.code !== "P2021") return false;
  const table = (error.meta as { driverAdapterError?: { cause?: { table?: string } } } | undefined)
    ?.driverAdapterError?.cause?.table;
  return table === "public.InfluencerDealNotificationRead";
}

export async function findInfluencerDealDetail(dealId: string, influencerUserId: string) {
  const prisma = await getPrisma();
  return prisma.deal.findFirst({
    where: { id: dealId, influencerUserId },
    include: {
      messages: { orderBy: { createdAt: "asc" } },
      disputes: { select: { id: true, status: true, reason: true }, take: 1 },
      brand: { select: { id: true, name: true, avatarUrl: true } },
    },
  });
}

export async function listNegotiationRoundsInfluencer(
  dealId: string,
  influencerUserId: string,
) {
  const deal = await findInfluencerDealDetail(dealId, influencerUserId);
  if (!deal) return null;
  return deal.messages.filter((m) => {
    const meta = m.metadata as { kind?: string } | null;
    return meta?.kind === "initial_offer" || meta?.kind === "counter_offer";
  });
}

export async function listDealMessagesInfluencer(dealId: string, influencerUserId: string) {
  const prisma = await getPrisma();
  const deal = await prisma.deal.findFirst({
    where: { id: dealId, influencerUserId },
    select: { id: true },
  });
  if (!deal) return null;
  return prisma.dealMessage.findMany({
    where: { dealId },
    orderBy: { createdAt: "asc" },
  });
}

export async function postInfluencerDealChatMessage(
  dealId: string,
  influencerUserId: string,
  body: string,
) {
  const prisma = await getPrisma();
  const deal = await prisma.deal.findFirst({
    where: { id: dealId, influencerUserId },
    select: { id: true, status: true },
  });
  if (!deal) return null;
  if (deal.status === "CANCELLED" || deal.status === "COMPLETED") {
    return "closed" as const;
  }
  return prisma.dealMessage.create({
    data: {
      dealId,
      senderRole: "INFLUENCER",
      influencerUserId,
      body,
      isSystem: false,
    },
  });
}


export async function transitionInfluencerDealIfStatus(
  dealId: string,
  influencerUserId: string,
  allowedFrom: DealStatus[],
  nextStatus: DealStatus,
  message: string,
) {
  const prisma = await getPrisma();
  return prisma.$transaction(async (tx) => {
    const deal = await tx.deal.findFirst({
      where: { id: dealId, influencerUserId },
      select: { id: true, status: true },
    });
    if (!deal) return "not_found" as const;
    if (!allowedFrom.includes(deal.status)) return "invalid_state" as const;

    let agreedAmount = undefined;
    if (nextStatus === "AGREED") {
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

    await tx.deal.update({
      where: { id: dealId },
      data: {
        status: nextStatus,
        ...(agreedAmount !== undefined ? { agreedAmount } : {}),
      },
    });
    await tx.dealMessage.create({
      data: {
        dealId,
        senderRole: "INFLUENCER",
        influencerUserId,
        body: message,
        isSystem: true,
        metadata: { kind: "status_change", status: nextStatus },
      },
    });
    return "ok" as const;
  });
}

export async function listOpenDirectOutreach(influencerUserId: string) {
  const prisma = await getPrisma();
  return prisma.directOutreach.findMany({
    where: { influencerUserId, status: "OPEN" },
    orderBy: { createdAt: "desc" },
    include: {
      brand: { select: { id: true, name: true, avatarUrl: true } },
    },
  });
}

export async function acceptDirectOutreach(
  outreachId: string,
  influencerUserId: string,
) {
  const prisma = await getPrisma();
  return prisma.$transaction(async (tx) => {
    const existingDeal = await tx.deal.findFirst({
      where: { directOutreachId: outreachId, influencerUserId },
    });
    if (existingDeal) {
      await tx.directOutreach.updateMany({
        where: { id: outreachId, influencerUserId, status: "OPEN" },
        data: { status: "REPLIED" },
      });
      return { kind: "ok" as const, deal: existingDeal, alreadyExists: true };
    }

    const outreach = await tx.directOutreach.findFirst({
      where: { id: outreachId, influencerUserId, status: "OPEN" },
      include: { brand: { select: { name: true } } },
    });
    if (!outreach) {
      const ownedOutreach = await tx.directOutreach.findFirst({
        where: { id: outreachId, influencerUserId },
        select: { status: true },
      });
      return ownedOutreach
        ? { kind: "closed" as const }
        : { kind: "not_found" as const };
    }

    const claimed = await tx.directOutreach.updateMany({
      where: { id: outreachId, influencerUserId, status: "OPEN" },
      data: { status: "REPLIED" },
    });
    if (claimed.count === 0) {
      const concurrentDeal = await tx.deal.findFirst({
        where: { directOutreachId: outreachId, influencerUserId },
      });
      return concurrentDeal
        ? { kind: "ok" as const, deal: concurrentDeal, alreadyExists: true }
        : { kind: "closed" as const };
    }

    const deal = await tx.deal.create({
      data: {
        brandId: outreach.brandId,
        influencerUserId,
        directOutreachId: outreach.id,
        status: "NEGOTIATING",
      },
    });
    await tx.dealMessage.create({
      data: {
        dealId: deal.id,
        senderRole: "BRAND",
        body: `Outreach from ${outreach.brand.name}: ${outreach.initialMessage}`,
        isSystem: true,
        metadata: { kind: "direct_outreach", outreachId: outreach.id },
      },
    });
    await tx.dealParticipant.createMany({
      data: [
        { dealId: deal.id, role: "BRAND" },
        { dealId: deal.id, role: "INFLUENCER", influencerUserId },
      ],
      skipDuplicates: true,
    });
    return { kind: "ok" as const, deal, alreadyExists: false };
  });
}

export async function declineDirectOutreach(
  outreachId: string,
  influencerUserId: string,
) {
  const prisma = await getPrisma();
  const updated = await prisma.directOutreach.updateMany({
    where: { id: outreachId, influencerUserId, status: "OPEN" },
    data: { status: "CLOSED" },
  });
  if (updated.count > 0) return "ok" as const;
  const outreach = await prisma.directOutreach.findFirst({
    where: { id: outreachId, influencerUserId },
    select: { status: true },
  });
  if (!outreach) return "not_found" as const;
  return outreach.status === "CLOSED" ? "ok" as const : "already_replied" as const;
}

export async function listInfluencerNotifications(influencerUserId: string, take = 30) {
  const prisma = await getPrisma();
  let notifications: Array<{
    id: string;
    title: string;
    message: string;
    createdAt: Date;
    read: boolean;
    href: string;
    type: string;
  }> = [];
  try {
    const campaignInvites = await prisma.campaignInvite.findMany({
      where: {
        influencerUserId,
        status: { in: ["SENT", "VIEWED"] },
      },
      orderBy: { sentAt: "desc" },
      take,
      include: {
        campaign: { select: { id: true, title: true } },
        brand: { select: { id: true, name: true } },
      },
    });
    const inviteNotifications = campaignInvites.map((invite) => ({
      id: invite.id,
      title: "New campaign invitation",
      message: `${invite.brand.name} invited you to "${invite.campaign.title}".`,
      createdAt: invite.sentAt,
      read: invite.status === "VIEWED",
      href: "/influencer/campaigns",
      type: "CAMPAIGN_INVITE",
    }));

    const deals = await prisma.deal.findMany({
      where: { influencerUserId },
      orderBy: { updatedAt: "desc" },
      take,
      include: {
        messages: { orderBy: { createdAt: "desc" }, take: 1 },
        disputes: {
          orderBy: { updatedAt: "desc" },
          take: 1,
          include: { messages: { orderBy: { createdAt: "desc" }, take: 1 } },
        },
        influencerNotificationReads: { where: { influencerUserId } },
      },
    });
    notifications = deals.flatMap((deal) => {
      const dealMessage = deal.messages[0];
      const disputeMessage = deal.disputes[0]?.messages[0];
      const disputeMessageIsLatest =
        !!disputeMessage &&
        (!dealMessage || disputeMessage.createdAt > dealMessage.createdAt);
      if (
        disputeMessageIsLatest &&
        !isDisputeMessageVisibleTo(disputeMessage.metadata, "INFLUENCER")
      ) {
        return [];
      }

      const meta = dealMessage?.metadata as { kind?: string } | null;
      return [{
        id: deal.id,
        title: meta?.kind === "counter_offer"
          ? "New counter offer"
          : `Deal ${deal.status.toLowerCase().replace(/_/g, " ")}`,
        message: disputeMessageIsLatest
          ? disputeMessage.body
          : dealMessage?.body ?? "Deal updated.",
        createdAt: disputeMessageIsLatest
          ? disputeMessage.createdAt
          : deal.updatedAt,
        read: deal.influencerNotificationReads.length > 0,
        href: `/influencer/deals/${deal.id}`,
        type: disputeMessageIsLatest ? "DISPUTE" : meta?.kind === "counter_offer" ? "COUNTER_OFFER" : "DEAL",
      }];
    });
    notifications = [...inviteNotifications, ...notifications].sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
    ).slice(0, take);
  } catch (error) {
    if (!isMissingInfluencerNotificationReadTable(error)) throw error;
    const deals = await prisma.deal.findMany({
      where: { influencerUserId },
      orderBy: { updatedAt: "desc" },
      take,
      include: {
        messages: { orderBy: { createdAt: "desc" }, take: 1 },
        disputes: {
          orderBy: { updatedAt: "desc" },
          take: 1,
          include: { messages: { orderBy: { createdAt: "desc" }, take: 1 } },
        },
      },
    });
    notifications = deals.flatMap((deal) => {
      const dealMessage = deal.messages[0];
      const disputeMessage = deal.disputes[0]?.messages[0];
      const disputeMessageIsLatest =
        !!disputeMessage &&
        (!dealMessage || disputeMessage.createdAt > dealMessage.createdAt);
      if (
        disputeMessageIsLatest &&
        !isDisputeMessageVisibleTo(disputeMessage.metadata, "INFLUENCER")
      ) {
        return [];
      }

      return [{
        id: deal.id,
        title: `Deal ${deal.status.toLowerCase().replace(/_/g, " ")}`,
        message: disputeMessageIsLatest
          ? disputeMessage.body
          : dealMessage?.body ?? "Deal updated.",
        createdAt: disputeMessageIsLatest
          ? disputeMessage.createdAt
          : deal.updatedAt,
        read: false,
        href: `/influencer/deals/${deal.id}`,
        type: disputeMessageIsLatest ? "DISPUTE" : "DEAL",
      }];
    });
  }
  const [outreaches, openOutreachCount] = await Promise.all([
    prisma.directOutreach.findMany({
      where: { influencerUserId, status: "OPEN" },
      orderBy: { createdAt: "desc" },
      take,
      include: { brand: { select: { name: true } } },
    }),
    prisma.directOutreach.count({
      where: { influencerUserId, status: "OPEN" },
    }),
  ]);
  const outreachNotifications = outreaches.map((outreach) => ({
    id: outreach.id,
    title: "New brand outreach",
    message: `${outreach.brand.name}: ${outreach.initialMessage}`,
    createdAt: outreach.createdAt,
    read: false,
    href: `/influencer/outreach?outreach=${encodeURIComponent(outreach.id)}`,
    type: "DIRECT_OUTREACH",
  }));
  notifications = [...notifications, ...outreachNotifications]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, take);
  const unreadCount =
    notifications.filter((n) => !n.read && n.type !== "DIRECT_OUTREACH").length +
    openOutreachCount;
  return { notifications, unreadCount };
}

export async function markInfluencerDealNotificationRead(
  influencerUserId: string,
  dealId: string,
) {
  const prisma = await getPrisma();
  const invite = await prisma.campaignInvite.findFirst({
    where: { id: dealId, influencerUserId },
    select: { id: true },
  });
  if (invite) {
    await prisma.campaignInvite.update({
      where: { id: invite.id },
      data: { status: "VIEWED" },
    });
    return true;
  }
  const deal = await prisma.deal.findFirst({
    where: { id: dealId, influencerUserId },
    select: { id: true },
  });
  if (!deal) return false;
  try {
    await prisma.influencerDealNotificationRead.upsert({
      where: {
        influencerUserId_dealId: { influencerUserId, dealId },
      },
      create: { influencerUserId, dealId },
      update: { readAt: new Date() },
    });
  } catch (error) {
    if (!isMissingInfluencerNotificationReadTable(error)) throw error;
  }
  return true;
}

export async function markAllInfluencerDealNotificationsRead(influencerUserId: string) {
  const prisma = await getPrisma();
  await prisma.campaignInvite.updateMany({
    where: {
      influencerUserId,
      status: "SENT",
    },
    data: { status: "VIEWED" },
  });
  const deals = await prisma.deal.findMany({
    where: { influencerUserId },
    select: { id: true },
  });
  if (deals.length === 0) return;
  try {
    await prisma.$transaction(
      deals.map((d) =>
        prisma.influencerDealNotificationRead.upsert({
          where: {
            influencerUserId_dealId: { influencerUserId, dealId: d.id },
          },
          create: { influencerUserId, dealId: d.id },
          update: { readAt: new Date() },
        }),
      ),
    );
  } catch (error) {
    if (!isMissingInfluencerNotificationReadTable(error)) throw error;
  }
}

export async function createInfluencerBrandReview(
  influencerUserId: string,
  dealId: string,
  data: { rating: number; comment?: string | undefined },
) {
  const prisma = await getPrisma();
  const deal = await prisma.deal.findFirst({
    where: { id: dealId, influencerUserId },
    select: { id: true, status: true, brandId: true },
  });

  if (!deal) return { error: "not_found" as const };
  if (deal.status !== "COMPLETED") return { error: "not_completed" as const };
  const existing = await prisma.influencerBrandReview.findUnique({
    where: { dealId },
    select: { id: true },
  });
  if (existing) return { error: "exists" as const };
  const review = await prisma.influencerBrandReview.create({
    data: {
      dealId,
      brandId: deal.brandId,
      influencerUserId,
      rating: data.rating,
      comment: data.comment?.trim() || null,
    },
  });

  return { review };
}

export async function createInfluencerDispute(
  dealId: string,
  influencerUserId: string,
  data: { reason: string; evidence?: unknown },
) {
  const prisma = await getPrisma();
  const deal = await prisma.deal.findFirst({
    where: { id: dealId, influencerUserId },
    select: { id: true, status: true },
  });
  if (!deal) return "deal_not_found" as const;
  if (deal.status !== "IN_PROGRESS" && deal.status !== "AGREED") {
    return "invalid_state" as const;
  }

  const existing = await prisma.dealDispute.findFirst({
    where: { dealId, status: { in: ["OPEN", "UNDER_REVIEW"] } },
  });
  if (existing) return "dispute_exists" as const;

  return prisma.$transaction(async (tx) => {
    const dispute = await tx.dealDispute.create({
      data: {
        dealId,
        raisedByInfluencerId: influencerUserId,
        raisedByRole: "INFLUENCER",
        reason: data.reason.trim(),
        ...(data.evidence !== undefined ? { evidence: data.evidence as Prisma.InputJsonValue } : {}),
        status: "OPEN",
      },
    });
    await tx.deal.update({ where: { id: dealId }, data: { status: "DISPUTED" } });
    await tx.dealMessage.create({
      data: {
        dealId,
        senderRole: "INFLUENCER",
        influencerUserId,
        body: `Influencer opened a dispute: ${data.reason.substring(0, 200)}`,
        isSystem: true,
        metadata: { kind: "dispute_opened", disputeId: dispute.id },
      },
    });
    await createAdminNotifications(tx, {
      type: "DISPUTE_OPENED",
      title: "New deal dispute",
      message: `An influencer opened a dispute for deal ${dealId}.`,
      href: `/disputes/${dispute.id}`,
      entityType: "DISPUTE",
      entityId: dispute.id,
    });
    return dispute;
  });
}

export async function markWorkDone(dealId: string, influencerUserId: string) {
  const prisma = await getPrisma();

  const deal = await prisma.deal.findUnique({
    where: { id: dealId },
    select: { status: true, influencerUserId: true },
  });

  if (!deal) throw new Error("Deal not found");
  if (deal.influencerUserId !== influencerUserId) throw new Error("Not authorized");
  if (deal.status !== "IN_PROGRESS") throw new Error("Deal must be in IN_PROGRESS status");

  const updated = await prisma.deal.update({
    where: { id: dealId },
    data: {
      status: "WORK_SUBMITTED",
      messages: {
        create: {
          senderRole: "INFLUENCER",
          influencerUserId,
          body: "Influencer has marked work as done and is awaiting brand approval.",
          isSystem: true,
          metadata: { kind: "work_submitted" },
        },
      },
    },
  });

  return updated;
}
