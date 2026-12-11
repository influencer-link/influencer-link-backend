import type { Request, Response } from "express";
import { getPrisma } from "../utils/prisma.js";
import * as onboardingService from "./onboarding.service.js";
import {
  onboardingSaveSchema,
} from "./onboarding.schema.js";

// ---------------------------------------------------------------------------
// GET /onboarding/status — Current onboarding state
// ---------------------------------------------------------------------------

export const getOnboardingStatus = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const prisma = await getPrisma();

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      status: true,
      influencerProfile: {
        select: {
          onboardingCompleted: true,
          onboardingWizardStep: true,
          displayName: true,
          bio: true,
          location: true,
          country: true,
          categories: true,
        },
      },
    },
  });

  if (!user || !user.influencerProfile) {
    return res.status(404).json({
      status: "error",
      message: "Influencer account not found.",
    });
  }

  const onboarding = await onboardingService.computeOnboardingState(
    prisma,
    user as Parameters<typeof onboardingService.computeOnboardingState>[1],
  );

  return res.status(200).json({
    status: "success",
    data: { onboarding },
  });
};

// ---------------------------------------------------------------------------
// POST /onboarding/complete
// ---------------------------------------------------------------------------

export const completeOnboarding = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;

  try {
    await onboardingService.completeOnboarding(userId);
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to complete onboarding.";
    return res.status(400).json({ status: "error", message });
  }

  const prisma = await getPrisma();
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      status: true,
      influencerProfile: {
        select: {
          onboardingCompleted: true,
          onboardingWizardStep: true,
          displayName: true,
          bio: true,
          location: true,
          country: true,
          categories: true,
        },
      },
    },
  });

  const onboarding = await onboardingService.computeOnboardingState(
    prisma,
    user as Parameters<typeof onboardingService.computeOnboardingState>[1],
  );

  return res.status(200).json({
    status: "success",
    message: "Onboarding complete! Your profile is now discoverable.",
    data: { onboarding },
  });
};

// ---------------------------------------------------------------------------
// PATCH /onboarding/save — Combined onboarding progress save
// ---------------------------------------------------------------------------

export const saveOnboarding = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const parsed = onboardingSaveSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid request payload.",
      details: parsed.error.flatten(),
    });
  }

  const payload = parsed.data;

  try {
    if (payload.wizardStep !== undefined) {
      await onboardingService.setOnboardingWizardStep(userId, payload.wizardStep);
    }
    if (payload.profileBasics) {
      await onboardingService.updateProfileBasics(userId, payload.profileBasics);
    }
    if (payload.categories) {
      await onboardingService.updateCategories(userId, payload.categories);
    }
    if (payload.rate) {
      await onboardingService.addFirstRate(userId, payload.rate);
    }
    if (payload.portfolio) {
      await onboardingService.addFirstPortfolioItem(userId, payload.portfolio);
    }
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to save onboarding progress.";
    const statusCode = message.includes("already taken")
      ? 409
      : message.includes("already completed")
        ? 409
        : 400;
    return res.status(statusCode).json({ status: "error", message });
  }

  const prisma = await getPrisma();
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      status: true,
      influencerProfile: {
        select: {
          onboardingCompleted: true,
          onboardingWizardStep: true,
          displayName: true,
          bio: true,
          location: true,
          country: true,
          categories: true,
        },
      },
    },
  });

  const onboarding = await onboardingService.computeOnboardingState(
    prisma,
    user as Parameters<typeof onboardingService.computeOnboardingState>[1],
  );

  return res.status(200).json({
    status: "success",
    message: "Onboarding progress saved.",
    data: { onboarding },
  });
};
