import { createHash, randomInt } from "node:crypto";
import type { PrismaClient, UserStatus } from "@prisma/client";
import { getPrisma } from "../utils/prisma.js";
import { computeOnboardingState } from "./onboarding.service.js";
import type { OnboardingState } from "./onboarding.service.js";

export type { OnboardingState };

export const userWithProfileSelect = {
  id: true,
  email: true,
  status: true,
  passwordHash: true,
  influencerProfile: {
    select: {
      onboardingCompleted: true,
      onboardingWizardStep: true,
      displayName: true,
      bio: true,
      location: true,
      country: true,
      categories: true,
      username: true,
      avatarUrl: true,
    },
  },
} as const;

export function generateEmailOtp() {
  return String(randomInt(100000, 1000000));
}

export function getOtpHash(otp: string) {
  return createHash("sha256").update(otp).digest("hex");
}

export async function findUserByEmail(email: string) {
  const prisma = await getPrisma();
  return prisma.user.findUnique({
    where: { email: email.toLowerCase().trim() },
    select: userWithProfileSelect,
  });
}

export async function findUserById(id: string) {
  const prisma = await getPrisma();
  return prisma.user.findUnique({
    where: { id },
    select: userWithProfileSelect,
  });
}

export async function findInfluencerByUsername(username: string) {
  const prisma = await getPrisma();
  return prisma.influencerProfile.findUnique({
    where: { username: username.toLowerCase().trim() },
    select: { id: true },
  });
}

export async function createInfluencer(data: {
  email: string;
  passwordHash: string;
  displayName: string;
  username: string;
}) {
  const prisma = await getPrisma();
  return prisma.user.create({
    data: {
      email: data.email.toLowerCase().trim(),
      passwordHash: data.passwordHash,
      status: "ACTIVE",
      termsAcceptedAt: new Date(),
      influencerProfile: {
        create: {
          displayName: data.displayName.trim(),
          username: data.username.trim().toLowerCase(),
          onboardingCompleted: false,
          onboardingWizardStep: 0,
        },
      },
    },
    select: {
      id: true,
      email: true,
      status: true,
      createdAt: true,
    },
  });
}

export async function upsertSignupOtp(data: {
  email: string;
  otpHash: string,
  otpExpiresAt: Date,
  payload: {
    displayName?: string;
    username?: string;
    passwordHash?: string;
    termsAccepted?: boolean;
    type?: string;
    role?: string;
  };
}) {
  const prisma = await getPrisma();
  return prisma.signupOtp.upsert({
    where: { email: data.email.toLowerCase().trim() },
    create: {
      email: data.email.toLowerCase().trim(),
      otpHash: data.otpHash,
      otpExpiresAt: data.otpExpiresAt,
      payload: data.payload,
    },
    update: {
      otpHash: data.otpHash,
      otpExpiresAt: data.otpExpiresAt,
      payload: data.payload,
    },
  });
}

export async function findSignupOtpByEmail(email: string) {
  const prisma = await getPrisma();
  return prisma.signupOtp.findUnique({
    where: { email: email.toLowerCase().trim() },
  });
}

export async function consumeSignupOtp(email: string) {
  const prisma = await getPrisma();
  return prisma.signupOtp.delete({
    where: { email: email.toLowerCase().trim() },
  });
}

export async function registerInfluencerAfterOtp(data: {
  email: string;
  otp: string;
}) {
  const prisma = await getPrisma();
  const normalizedEmail = data.email.toLowerCase().trim();
  const otpHash = getOtpHash(data.otp);

  return prisma.$transaction(async (tx) => {
    const pending = await tx.signupOtp.findUnique({
      where: { email: normalizedEmail },
    });

    if (!pending) {
      throw new Error("No pending signup found. Please register again.");
    }

    if (pending.otpExpiresAt.getTime() < Date.now()) {
      throw new Error("OTP has expired. Please request a new OTP.");
    }

    if (pending.otpHash !== otpHash) {
      throw new Error("Invalid OTP.");
    }

    const payload = pending.payload as {
      displayName?: string;
      username?: string;
      passwordHash?: string;
      termsAccepted?: boolean;
    };

    if (!payload.passwordHash) {
      throw new Error("Pending signup payload is invalid. Please register again.");
    }

    const existingUser = await tx.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true },
    });
    if (existingUser) {
      await tx.signupOtp.delete({ where: { email: normalizedEmail } });
      throw new Error("An account with this email already exists.");
    }

    const normalizedUsername = payload.username?.trim().toLowerCase();
    if (normalizedUsername) {
      const existingUsername = await tx.influencerProfile.findUnique({
        where: { username: normalizedUsername },
        select: { id: true },
      });
      if (existingUsername) {
        throw new Error("Username is already taken.");
      }
    }

    const created = await tx.user.create({
      data: {
        email: normalizedEmail,
        passwordHash: payload.passwordHash,
        status: "ACTIVE",
        termsAcceptedAt: new Date(),
        influencerProfile: {
          create: {
            displayName: payload.displayName?.trim() || null,
            username: normalizedUsername ?? null,
            onboardingCompleted: false,
            onboardingWizardStep: 0,
          },
        },
      },
      select: userWithProfileSelect,
    });

    await tx.signupOtp.delete({ where: { email: normalizedEmail } });
    return created;
  });
}

export async function updateInfluencerPassword(email: string, passwordHash: string) {
  const prisma = await getPrisma();
  return prisma.user.update({
    where: { email: email.toLowerCase().trim() },
    data: { passwordHash },
  });
}

/**
 * Compute the full onboarding state for an influencer user.
 * Used in login, getMe, and verify-email responses.
 */
export async function getInfluencerOnboardingState(
  prisma: PrismaClient,
  user: {
    id: string;
    status: UserStatus;
    influencerProfile: {
      onboardingCompleted: boolean;
      onboardingWizardStep: number;
      displayName: string | null;
      bio: string | null;
      location: string | null;
      country: string | null;
      categories: string[];
    } | null;
  },
): Promise<OnboardingState> {
  return computeOnboardingState(prisma, user);
}
