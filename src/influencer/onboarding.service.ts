import type { PrismaClient, UserStatus } from "@prisma/client";
import { getPrisma } from "../utils/prisma.js";
import { validateServicePlatformCompatibility } from "../utils/service-compatibility.js";

/** 0-based onboarding modal screens (keep frontend steps aligned with these). */
export const OnboardingWizardScreen = {
  BASICS: 0,
  CATEGORIES: 1,
  SOCIAL: 2,
  RATES: 3,
  PORTFOLIO: 4,
  /** All sections filled; call POST /onboarding/complete */
  FINISH: 5,
} as const;

// ---------------------------------------------------------------------------
// Onboarding state (login / me / dashboard)
// ---------------------------------------------------------------------------

export type OnboardingState = {
  onboardingCompleted: boolean;
  /** Persisted cursor from DB; advances when each section is saved (PATCH can lower for "back"). */
  onboardingWizardStep: number;
  /** First screen that still has missing data — safest default to reopen the modal. */
  suggestedWizardStep: number;
  /** True when POST /onboarding/complete is allowed (portfolio optional). */
  canCompleteOnboarding: boolean;
  canAccessDashboard: boolean;
  profileCompletionPercent: number;
  steps: {
    emailVerified: boolean;
    profileBasicsFilled: boolean;
    categoriesSelected: boolean;
    socialConnected: boolean;
    ratesConfigured: boolean;
    portfolioAdded: boolean;
  };
};

type UserForOnboarding = {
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
};

function isProfileBasicsFilled(profile: UserForOnboarding["influencerProfile"]): boolean {
  if (!profile) return false;
  const bioOk = Boolean(profile.bio?.trim()?.length);
  const locationOk =
    Boolean(profile.location?.trim()?.length) &&
    Boolean(profile.country?.trim()?.length);
  return bioOk || locationOk;
}

function computeSuggestedWizardStep(
  steps: OnboardingState["steps"],
): number {
  if (!steps.profileBasicsFilled) return OnboardingWizardScreen.BASICS;
  if (!steps.categoriesSelected) return OnboardingWizardScreen.CATEGORIES;
  if (!steps.socialConnected) return OnboardingWizardScreen.SOCIAL;
  // Rate card and portfolio are optional; user can still complete onboarding.
  return OnboardingWizardScreen.FINISH;
}

export async function computeOnboardingState(
  prisma: PrismaClient,
  user: UserForOnboarding,
): Promise<OnboardingState> {
  const profile = user.influencerProfile;
  const emailVerified = true;

  const profileBasicsFilled = isProfileBasicsFilled(profile);

  const categoriesSelected = Boolean(
    profile?.categories && profile.categories.length > 0,
  );

  let socialConnected = false;
  let ratesConfigured = false;
  let portfolioAdded = false;

  const [socialCount, rateCount, portfolioCount] = await Promise.all([
    prisma.socialAccount.count({
      where: { userId: user.id, status: "CONNECTED" },
    }),
    prisma.influencerRate.count({
      where: { userId: user.id },
    }),
    prisma.portfolioItem.count({
      where: { userId: user.id },
    }),
  ]);

  socialConnected = socialCount > 0;
  ratesConfigured = rateCount > 0;
  portfolioAdded = portfolioCount > 0;

  const onboardingCompleted = Boolean(profile?.onboardingCompleted);

  const canAccessDashboard = user.status === "ACTIVE";

  const steps: OnboardingState["steps"] = {
    emailVerified,
    profileBasicsFilled,
    categoriesSelected,
    socialConnected,
    ratesConfigured,
    portfolioAdded,
  };

  const suggestedWizardStep = computeSuggestedWizardStep(steps);

  const canCompleteOnboarding =
    profileBasicsFilled &&
    categoriesSelected &&
    socialConnected &&
    Boolean(profile?.displayName?.trim());

  const weights = {
    emailVerified: 10,
    profileBasicsFilled: 20,
    categoriesSelected: 15,
    socialConnected: 25,
    ratesConfigured: 15,
    portfolioAdded: 15,
  };
  let earned = 0;
  if (emailVerified) earned += weights.emailVerified;
  if (profileBasicsFilled) earned += weights.profileBasicsFilled;
  if (categoriesSelected) earned += weights.categoriesSelected;
  if (socialConnected) earned += weights.socialConnected;
  if (ratesConfigured) earned += weights.ratesConfigured;
  if (portfolioAdded) earned += weights.portfolioAdded;

  return {
    onboardingCompleted,
    onboardingWizardStep: profile?.onboardingWizardStep ?? 0,
    suggestedWizardStep,
    canCompleteOnboarding,
    canAccessDashboard,
    profileCompletionPercent: onboardingCompleted ? 100 : earned,
    steps,
  };
}

// ---------------------------------------------------------------------------
// Step update helpers
// ---------------------------------------------------------------------------

async function advanceWizardStepAtLeast(userId: string, minStep: number) {
  const prisma = await getPrisma();
  const profile = await prisma.influencerProfile.findUnique({
    where: { userId },
    select: { onboardingWizardStep: true, onboardingCompleted: true },
  });
  if (!profile || profile.onboardingCompleted) return;
  const next = Math.max(profile.onboardingWizardStep, minStep);
  if (next !== profile.onboardingWizardStep) {
    await prisma.influencerProfile.update({
      where: { userId },
      data: { onboardingWizardStep: next },
    });
  }
}

/** Call after a social account reaches CONNECTED (Meta / YouTube / etc.). */
export async function markWizardSocialSectionSaved(userId: string) {
  const prisma = await getPrisma();
  await prisma.influencerProfile.update({
    where: { userId },
    data: { isVerified: true },
  });
  await advanceWizardStepAtLeast(userId, OnboardingWizardScreen.RATES);
}

export async function setOnboardingWizardStep(userId: string, step: number) {
  if (!Number.isInteger(step) || step < 0 || step > 50) {
    throw new Error("wizard step must be an integer between 0 and 50.");
  }

  const prisma = await getPrisma();
  const profile = await prisma.influencerProfile.findUnique({
    where: { userId },
    select: { id: true, onboardingCompleted: true },
  });

  if (!profile) {
    throw new Error("Influencer profile not found.");
  }

  if (profile.onboardingCompleted) {
    throw new Error("Onboarding is already completed.");
  }

  await prisma.influencerProfile.update({
    where: { userId },
    data: { onboardingWizardStep: step },
  });
}

export async function updateProfileBasics(
  userId: string,
  data: {
    displayName: string;
    username?: string | undefined;
    bio?: string | undefined;
    avatarUrl?: string | undefined;
    location?: string | undefined;
    country?: string | undefined;
  },
) {
  const prisma = await getPrisma();

  if (data.username) {
    const existing = await prisma.influencerProfile.findUnique({
      where: { username: data.username.toLowerCase().trim() },
      select: { userId: true },
    });
    if (existing && existing.userId !== userId) {
      throw new Error("Username is already taken.");
    }
  }

  await prisma.influencerProfile.update({
    where: { userId },
    data: {
      displayName: data.displayName.trim(),
      ...(data.username
        ? { username: data.username.toLowerCase().trim() }
        : {}),
      bio: data.bio?.trim() ?? null,
      avatarUrl: data.avatarUrl ?? null,
      location: data.location?.trim() ?? null,
      country: data.country?.trim() ?? null,
    },
  });

  await advanceWizardStepAtLeast(
    userId,
    OnboardingWizardScreen.CATEGORIES,
  );
}

export async function updateCategories(
  userId: string,
  data: {
    categories: string[];
    niches: string[];
    primaryLanguage?: string | undefined;
    additionalLanguages: string[];
  },
) {
  const prisma = await getPrisma();

  await prisma.influencerProfile.update({
    where: { userId },
    data: {
      categories: data.categories,
      niches: data.niches,
      primaryLanguage: data.primaryLanguage?.trim() ?? null,
      additionalLanguages: data.additionalLanguages,
    },
  });

  await advanceWizardStepAtLeast(userId, OnboardingWizardScreen.SOCIAL);
}

export async function addFirstRate(
  userId: string,
  data: {
    platforms: any[];
    serviceType: any;
    basePriceInr: number;
    deliveryDays?: number | undefined;
    revisionsIncluded?: number | undefined;
    serviceDescription?: string | undefined;
    deliverablesSummary?: string | undefined;
    customQuoteAllowed?: boolean | undefined;
  },
) {
  const prisma = await getPrisma();

  if (!validateServicePlatformCompatibility(data.serviceType, data.platforms)) {
    throw new Error(`The selected service type "${data.serviceType}" is not compatible with one or more of the selected platforms: ${data.platforms.join(", ")}`);
  }

  await prisma.influencerRate.create({
    data: {
      userId,
      platforms: data.platforms,
      serviceType: data.serviceType,
      basePriceInr: data.basePriceInr,
      deliveryDays: data.deliveryDays ?? null,
      revisionsIncluded: data.revisionsIncluded ?? null,
      serviceDescription: data.serviceDescription ?? null,
      deliverablesSummary: data.deliverablesSummary ?? null,
      customQuoteAllowed: data.customQuoteAllowed ?? true,
    },
  });

  await advanceWizardStepAtLeast(userId, OnboardingWizardScreen.PORTFOLIO);
}

export async function addFirstPortfolioItem(
  userId: string,
  data: {
    platform: string;
    url: string;
    title?: string | undefined;
    description?: string | undefined;
  },
) {
  const prisma = await getPrisma();

  await prisma.portfolioItem.create({
    data: {
      userId,
      platform: data.platform,
      url: data.url,
      title: data.title?.trim() ?? null,
      description: data.description?.trim() ?? null,
      source: "MANUAL",
    },
  });

  await advanceWizardStepAtLeast(userId, OnboardingWizardScreen.FINISH);
}

/**
 * Mark onboarding finished and profile discoverable.
 *
 * Required before complete: active account, display name, basics (short bio OR location+country),
 * at least one category, and at least one CONNECTED social account.
 * Rate card and portfolio are optional.
 */
export async function completeOnboarding(userId: string) {
  const prisma = await getPrisma();

  const profile = await prisma.influencerProfile.findUnique({
    where: { userId },
    select: {
      displayName: true,
      bio: true,
      location: true,
      country: true,
      categories: true,
      onboardingCompleted: true,
    },
  });

  if (!profile) {
    throw new Error("Influencer profile not found.");
  }

  if (profile.onboardingCompleted) {
    return;
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { status: true },
  });

  if (!user || user.status !== "ACTIVE") {
    throw new Error("Account must be active before completing onboarding.");
  }

  if (!profile.displayName?.trim()) {
    throw new Error("Display name is required.");
  }

  const basicsOk =
    Boolean(profile.bio?.trim()?.length) ||
    (Boolean(profile.location?.trim()?.length) &&
      Boolean(profile.country?.trim()?.length));

  if (!basicsOk) {
    throw new Error(
      "Add a short bio or your location and country before completing onboarding.",
    );
  }

  if (!profile.categories || profile.categories.length === 0) {
    throw new Error("At least one category must be selected.");
  }

  const socialCount = await prisma.socialAccount.count({
    where: { userId, status: "CONNECTED" },
  });

  if (socialCount === 0) {
    throw new Error("Connect at least one social account to verify your presence.");
  }

  await prisma.influencerProfile.update({
    where: { userId },
    data: {
      onboardingCompleted: true,
      isDiscoverable: true,
      profileCompletionPercent: 100,
      onboardingWizardStep: OnboardingWizardScreen.FINISH,
    },
  });
}
