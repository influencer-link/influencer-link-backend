import { createHash, createSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { envConfig } from "../utils/env.js";
import { logger } from "../utils/logger.js";
import { getPrisma } from "../utils/prisma.js";

export type SocialDailyQueueMessage = {
  userId: string;
  socialAccountId: string;
  platform: "YOUTUBE" | "INSTAGRAM" | "FACEBOOK";
  date: string; // YYYY-MM-DD
};

let cachedPrivateKey: string | null = null;

function resolveOciPrivateKey(): string | null {
  if (cachedPrivateKey) return cachedPrivateKey;
  if (envConfig.OCI_PRIVATE_KEY) {
    cachedPrivateKey = envConfig.OCI_PRIVATE_KEY.replace(/\\n/g, "\n");
    return cachedPrivateKey;
  }
  if (envConfig.OCI_PRIVATE_KEY_PATH) {
    cachedPrivateKey = readFileSync(envConfig.OCI_PRIVATE_KEY_PATH, "utf8");
    return cachedPrivateKey;
  }
  return null;
}

export function isOciQueueConfigured(): boolean {
  return Boolean(
    envConfig.OCI_QUEUE_ENDPOINT &&
      envConfig.OCI_QUEUE_ID &&
      envConfig.OCI_TENANCY_OCID &&
      envConfig.OCI_USER_OCID &&
      envConfig.OCI_FINGERPRINT &&
      (envConfig.OCI_PRIVATE_KEY || envConfig.OCI_PRIVATE_KEY_PATH),
  );
}

/**
 * Signs an OCI REST API request using OCI HTTP Signature v1 (rsa-sha256).
 */
function signOciPostRequest(url: URL, body: string) {
  const privateKey = resolveOciPrivateKey();
  if (
    !privateKey ||
    !envConfig.OCI_TENANCY_OCID ||
    !envConfig.OCI_USER_OCID ||
    !envConfig.OCI_FINGERPRINT
  ) {
    throw new Error("OCI Queue credentials are not fully configured.");
  }

  const dateHeader = new Date().toUTCString();
  const contentSha256 = createHash("sha256").update(body, "utf8").digest("base64");
  const contentLength = Buffer.byteLength(body, "utf8").toString();
  const requestTarget = `${url.pathname}${url.search}`;

  const headersToSign = [
    `(request-target): post ${requestTarget}`,
    `date: ${dateHeader}`,
    `host: ${url.host}`,
    `content-length: ${contentLength}`,
    `content-type: application/json`,
    `x-content-sha256: ${contentSha256}`,
  ].join("\n");

  const signer = createSign("RSA-SHA256");
  signer.update(headersToSign, "utf8");
  const signature = signer.sign(privateKey, "base64");

  const keyId = `${envConfig.OCI_TENANCY_OCID}/${envConfig.OCI_USER_OCID}/${envConfig.OCI_FINGERPRINT}`;
  const authorization =
    `Signature version="1",keyId="${keyId}",algorithm="rsa-sha256",` +
    `headers="(request-target) date host content-length content-type x-content-sha256",` +
    `signature="${signature}"`;

  return {
    date: dateHeader,
    host: url.host,
    "content-length": contentLength,
    "content-type": "application/json",
    "x-content-sha256": contentSha256,
    authorization,
  };
}

/**
 * Publishes messages to Oracle Cloud Infrastructure (OCI) Queue in batches of 20.
 */
export async function publishToOciQueue(messages: SocialDailyQueueMessage[]) {
  if (messages.length === 0) {
    return { queued: 0, skipped: false };
  }

  if (!isOciQueueConfigured()) {
    logger.info(
      { count: messages.length, platform: messages[0]?.platform },
      "OCI Queue env vars not configured; skipping queue publish.",
    );
    return { queued: 0, skipped: true };
  }

  const baseEndpoint = envConfig.OCI_QUEUE_ENDPOINT!.replace(/\/$/, "");
  const queueId = encodeURIComponent(envConfig.OCI_QUEUE_ID!);
  const endpointUrl = new URL(`${baseEndpoint}/20210201/queues/${queueId}/messages`);

  let totalQueued = 0;
  const BATCH_SIZE = 20; // OCI Queue PutMessages max batch size

  for (let i = 0; i < messages.length; i += BATCH_SIZE) {
    const batch = messages.slice(i, i + BATCH_SIZE);
    const body = JSON.stringify({
      messages: batch.map((msg) => ({
        content: JSON.stringify(msg),
      })),
    });

    const headers = signOciPostRequest(endpointUrl, body);
    const response = await fetch(endpointUrl.toString(), {
      method: "POST",
      headers,
      body,
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      throw new Error(
        `OCI Queue PutMessages failed (${response.status}): ${errorText.slice(0, 400)}`,
      );
    }
    totalQueued += batch.length;
  }

  logger.info(
    { totalQueued, platform: messages[0]?.platform, userId: messages[0]?.userId },
    "Published social daily sync messages to OCI Queue.",
  );

  return { queued: totalQueued, skipped: false };
}

/**
 * Checks the last stored date in SocialDailyMetric for this socialAccountId.
 * - If no data exists yet: enqueues 1 message per day for the last `maxDays` (default 90).
 * - If data exists: enqueues 1 message per day from `lastStoredDate` up to `today` (capped at `maxDays`).
 */
export async function enqueueSocialBackfillDays(
  input: {
    userId: string;
    socialAccountId: string;
    platform: "YOUTUBE" | "INSTAGRAM" | "FACEBOOK";
  },
  maxDays = 90,
) {
  const prisma = await getPrisma();
  const today = new Date();
  const todayUtc = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()),
  );

  const minStartUtc = new Date(todayUtc);
  minStartUtc.setUTCDate(todayUtc.getUTCDate() - (maxDays - 1));

  const latestMetric = await prisma.socialDailyMetric.findFirst({
    where: { socialAccountId: input.socialAccountId },
    orderBy: { date: "desc" },
    select: { date: true },
  });

  const isFirstSync = !latestMetric?.date;
  let startUtc = minStartUtc;

  if (latestMetric?.date) {
    const parsedLast = new Date(`${latestMetric.date}T00:00:00Z`);
    if (!Number.isNaN(parsedLast.getTime()) && parsedLast > minStartUtc) {
      startUtc = parsedLast <= todayUtc ? parsedLast : todayUtc;
    }
  }

  const messages: SocialDailyQueueMessage[] = [];
  const cursor = new Date(startUtc);
  while (cursor <= todayUtc) {
    messages.push({
      userId: input.userId,
      socialAccountId: input.socialAccountId,
      platform: input.platform,
      date: cursor.toISOString().slice(0, 10),
    });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  const publishResult = await publishToOciQueue(messages);
  return {
    ...publishResult,
    isFirstSync,
    daysCount: messages.length,
    startDate: messages[0]?.date ?? null,
    endDate: messages[messages.length - 1]?.date ?? null,
  };
}
