import { InfluencerServiceType, SocialPlatform } from "@prisma/client";

export const SERVICE_PLATFORM_COMPATIBILITY: Record<InfluencerServiceType, SocialPlatform[]> = {
  SHORT_VIDEO: ["INSTAGRAM", "YOUTUBE", "FACEBOOK"],
  LONG_VIDEO: ["YOUTUBE", "FACEBOOK"],
  IMAGE_POST: ["INSTAGRAM", "FACEBOOK"],
  STORY_STATUS: ["INSTAGRAM", "FACEBOOK"],
  CAROUSEL: ["INSTAGRAM", "FACEBOOK"],
  LIVE_STREAM: ["INSTAGRAM", "YOUTUBE", "FACEBOOK"],
};

export function validateServicePlatformCompatibility(serviceType: InfluencerServiceType, platforms: SocialPlatform[]) {
  const allowed = SERVICE_PLATFORM_COMPATIBILITY[serviceType];
  if (!allowed) return false;
  return platforms.every(p => allowed.includes(p));
}
