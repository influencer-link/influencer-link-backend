import jwt from "jsonwebtoken";
import { envConfig } from "./env.js";

type AccessRole = "INFLUENCER" | "BRAND" | "ADMIN";

function signAccessToken(user: { id: string; email: string }, role: AccessRole) {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      role,
    },
    envConfig.JWT_SECRET,
    {
      expiresIn: "7d",
      issuer: "influencehub-api",
    },
  );
}

export function signInfluencerAccessToken(user: {
  id: string;
  email: string;
}) {
  return signAccessToken(user, "INFLUENCER");
}

export function signBrandAccessToken(user: { 
  id: string; 
  email: string; 
  brandId: string; 
  brandRole: "OWNER" | "ADMIN" | "MEMBER" 
}) {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      role: "BRAND",
      brandId: user.brandId,
      brandRole: user.brandRole,
    },
    envConfig.JWT_SECRET,
    {
      expiresIn: "7d",
      issuer: "influencehub-api",
    },
  );
}

export function signAdminAccessToken(user: { id: string; email: string }) {
  return signAccessToken(user, "ADMIN");
}
