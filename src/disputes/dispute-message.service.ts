import { Prisma } from "@prisma/client";
import type { DealParticipantRole } from "@prisma/client";
import { getPrisma } from "../utils/prisma.js";
import { createAdminNotifications } from "../utils/admin-notifications.js";
import { logger } from "../utils/logger.js";
import type { DisputeAttachmentInput } from "./dispute-message.schema.js";

export type DisputeAudience = "BRAND" | "INFLUENCER" | "BOTH";
export type DisputeMessageKind =
  | "MESSAGE"
  | "EVIDENCE_REQUEST"
  | "PARTICIPANT_MESSAGE"
  | "EVIDENCE_SUBMISSION";

type DisputeMessageAuthor =
  | { role: "BRAND"; brandId: string; brandMemberId: string }
  | { role: "INFLUENCER"; influencerUserId: string };

const disputeMessageInclude = {
  adminUser: { select: { id: true, email: true } },
  brandMember: { select: { id: true, email: true } },
  influencerUser: {
    select: {
      id: true,
      email: true,
      influencerProfile: { select: { displayName: true } },
    },
  },
} satisfies Prisma.DisputeMessageInclude;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function getDisputeAudience(metadata: unknown): DisputeAudience {
  if (!isRecord(metadata)) return "BOTH";
  const audience = metadata.audience;
  return audience === "BRAND" || audience === "INFLUENCER" || audience === "BOTH"
    ? audience
    : "BOTH";
}

export function isDisputeMessageVisibleTo(
  metadata: unknown,
  role: "BRAND" | "INFLUENCER",
) {
  const audience = getDisputeAudience(metadata);
  return audience === "BOTH" || audience === role;
}

function audienceIncludes(audience: DisputeAudience, role: "BRAND" | "INFLUENCER") {
  return audience === "BOTH" || audience === role;
}

function isMissingNotificationReadTable(error: unknown, table: string) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2021") {
    return false;
  }
  const missingTable = (
    error.meta as { driverAdapterError?: { cause?: { table?: string } } } | undefined
  )?.driverAdapterError?.cause?.table;
  return missingTable === `public.${table}`;
}

async function updatePartyNotificationReads(
  deal: { id: string; brandId: string; influencerUserId: string },
  audience: DisputeAudience,
  senderRole: DealParticipantRole,
) {
  const prisma = await getPrisma();
  const now = new Date();
  const notifyBrand =
    audienceIncludes(audience, "BRAND") && senderRole !== "BRAND";
  const notifyInfluencer =
    audienceIncludes(audience, "INFLUENCER") && senderRole !== "INFLUENCER";

  const brandReadUpdate = async () => {
    try {
      if (notifyBrand) {
        await prisma.brandDealNotificationRead.deleteMany({
          where: { dealId: deal.id },
        });
        return;
      }

      const members = await prisma.brandMember.findMany({
        where: { brandId: deal.brandId },
        select: { id: true },
      });
      if (members.length > 0) {
        await prisma.brandDealNotificationRead.createMany({
          data: members.map(({ id }) => ({
            brandMemberId: id,
            dealId: deal.id,
            readAt: now,
          })),
          skipDuplicates: true,
        });
      }
    } catch (error) {
      if (!isMissingNotificationReadTable(error, "BrandDealNotificationRead")) {
        throw error;
      }
      logger.warn({ error }, "Brand deal notification read table is unavailable.");
    }
  };

  const influencerReadUpdate = async () => {
    try {
      if (notifyInfluencer) {
        await prisma.influencerDealNotificationRead.deleteMany({
          where: { dealId: deal.id, influencerUserId: deal.influencerUserId },
        });
        return;
      }

      await prisma.influencerDealNotificationRead.upsert({
        where: {
          influencerUserId_dealId: {
            influencerUserId: deal.influencerUserId,
            dealId: deal.id,
          },
        },
        create: {
          influencerUserId: deal.influencerUserId,
          dealId: deal.id,
          readAt: now,
        },
        update: { readAt: now },
      });
    } catch (error) {
      if (!isMissingNotificationReadTable(error, "InfluencerDealNotificationRead")) {
        throw error;
      }
      logger.warn({ error }, "Influencer deal notification read table is unavailable.");
    }
  };

  await Promise.all([brandReadUpdate(), influencerReadUpdate()]);
}

export async function listParticipantDisputeMessages(
  disputeId: string,
  role: "BRAND" | "INFLUENCER",
  participantId: string,
) {
  const prisma = await getPrisma();
  const where =
    role === "BRAND"
      ? { id: disputeId, deal: { is: { brandId: participantId } } }
      : { id: disputeId, deal: { is: { influencerUserId: participantId } } };
  const dispute = await prisma.dealDispute.findFirst({
    where,
    select: { id: true },
  });
  if (!dispute) return null;

  const messages = await prisma.disputeMessage.findMany({
    where: { disputeId },
    include: disputeMessageInclude,
    orderBy: { createdAt: "asc" },
  });
  return messages.filter((message) =>
    isDisputeMessageVisibleTo(message.metadata, role),
  );
}

export async function addAdminDisputeMessage(
  disputeId: string,
  adminUserId: string,
  content: string,
  audience: DisputeAudience,
  kind: "MESSAGE" | "EVIDENCE_REQUEST",
) {
  const prisma = await getPrisma();
  const result = await prisma.$transaction(async (tx) => {
    const dispute = await tx.dealDispute.findUnique({
      where: { id: disputeId },
      select: {
        id: true,
        status: true,
        deal: {
          select: { id: true, brandId: true, influencerUserId: true },
        },
      },
    });
    if (!dispute) return null;
    if (dispute.status === "RESOLVED" || dispute.status === "CLOSED") {
      return { error: "dispute_closed" as const };
    }

    const now = new Date();
    const message = await tx.disputeMessage.create({
      data: {
        disputeId,
        adminUserId,
        senderRole: "ADMIN",
        body: content,
        metadata: { audience, kind },
      },
      include: disputeMessageInclude,
    });
    await tx.dealDispute.update({
      where: { id: disputeId },
      data: { updatedAt: now },
    });
    await tx.deal.update({
      where: { id: dispute.deal.id },
      data: { updatedAt: now },
    });

    return { message, deal: dispute.deal };
  });

  if (!result || "error" in result) return result;
  await updatePartyNotificationReads(result.deal, audience, "ADMIN");
  return { message: result.message };
}

export async function addParticipantDisputeMessage(
  disputeId: string,
  author: DisputeMessageAuthor,
  input: {
    content: string;
    shareWithBoth: boolean;
    attachments: DisputeAttachmentInput[];
  },
) {
  const prisma = await getPrisma();
  const { role } = author;
  const audience: DisputeAudience = input.shareWithBoth ? "BOTH" : role;
  const kind: DisputeMessageKind =
    input.attachments.length > 0 ? "EVIDENCE_SUBMISSION" : "PARTICIPANT_MESSAGE";

  const result = await prisma.$transaction(async (tx) => {
    const where =
      author.role === "BRAND"
        ? { id: disputeId, deal: { is: { brandId: author.brandId } } }
        : { id: disputeId, deal: { is: { influencerUserId: author.influencerUserId } } };
    const dispute = await tx.dealDispute.findFirst({
      where,
      select: {
        id: true,
        status: true,
        deal: {
          select: { id: true, brandId: true, influencerUserId: true },
        },
      },
    });
    if (!dispute) return null;
    if (dispute.status === "RESOLVED" || dispute.status === "CLOSED") {
      return { error: "dispute_closed" as const };
    }

    const now = new Date();
    const metadata: Prisma.InputJsonObject = {
      audience,
      kind,
      attachments: input.attachments.map((attachment) => ({
        url: attachment.url,
        ...(attachment.fileName ? { fileName: attachment.fileName } : {}),
        ...(attachment.mimeType ? { mimeType: attachment.mimeType } : {}),
        ...(attachment.bytes != null ? { bytes: attachment.bytes } : {}),
      })),
    };
    const message = await tx.disputeMessage.create({
      data: {
        disputeId,
        senderRole: role,
        ...(author.role === "BRAND"
          ? { brandMemberId: author.brandMemberId }
          : { influencerUserId: author.influencerUserId }),
        body: input.content || (kind === "EVIDENCE_SUBMISSION" ? "Submitted requested evidence." : ""),
        metadata,
      },
      include: disputeMessageInclude,
    });
    await tx.dealDispute.update({
      where: { id: disputeId },
      data: { updatedAt: now },
    });
    await tx.deal.update({
      where: { id: dispute.deal.id },
      data: { updatedAt: now },
    });
    await createAdminNotifications(tx, {
      type: "DISPUTE_MESSAGE",
      title: "New dispute response",
      message: `A ${role === "BRAND" ? "brand" : "influencer"} posted a message or evidence on dispute ${disputeId}.`,
      href: `/disputes/${disputeId}`,
      entityType: "DISPUTE",
      entityId: disputeId,
    });

    return { message, deal: dispute.deal };
  });

  if (!result || "error" in result) return result;
  await updatePartyNotificationReads(result.deal, audience, role);
  return { message: result.message };
}
