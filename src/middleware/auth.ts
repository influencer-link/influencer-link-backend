import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { envConfig } from "../utils/env.js";
import { getPrisma } from "../utils/prisma.js";


type AccessTokenPayload = jwt.JwtPayload & {
  sub?: string;
  email?: string;
  role?: "INFLUENCER" | "BRAND" | "ADMIN";
  brandId?: string;
  brandRole?: "OWNER" | "ADMIN" | "MEMBER";
};

export function tryAuthenticateJwt(
  req: Request,
  _res: Response,
  next: NextFunction,
) {
  const header = req.headers.authorization;
  const token =
    typeof header === "string" && header.startsWith("Bearer ")
      ? header.slice("Bearer ".length).trim()
      : null;

  if (!token) {
    return next();
  }

  try {
    const decoded = jwt.verify(
      token,
      envConfig.JWT_SECRET,
    ) as AccessTokenPayload;

    if (
      typeof decoded.sub === "string" &&
      typeof decoded.email === "string" &&
      decoded.role
    ) {
      req.auth = {
        userId: decoded.sub,
        email: decoded.email,
        role: decoded.role,
        ...(decoded.brandId ? { brandId: decoded.brandId } : {}),
        ...(decoded.brandRole ? { brandRole: decoded.brandRole } : {}),
      };
    }
  } catch {
    // Invalid token — leave req.auth unset; requireAuth will reject if needed.
  }

  return next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.auth) {
    return res.status(401).json({
      status: "error",
      message: "Authentication required.",
    });
  }
  return next();
}

export function requireInfluencer(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  if (req.auth?.role !== "INFLUENCER") {
    return res.status(403).json({
      status: "error",
      message: "Influencer access only.",
    });
  }
  return next();
}

export function requireBrand(req: Request, res: Response, next: NextFunction) {
  if (req.auth?.role !== "BRAND") {
    return res.status(403).json({
      status: "error",
      message: "Brand access only.",
    });
  }
  return next();
}

export function requireBrandRole(roles: ("OWNER" | "ADMIN" | "MEMBER")[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.auth?.role !== "BRAND") {
      return res.status(403).json({ status: "error", message: "Brand access only." });
    }
    if (!req.auth.brandRole || !roles.includes(req.auth.brandRole)) {
      return res.status(403).json({ 
        status: "error", 
        message: `Insufficient permissions. Required roles: ${roles.join(", ")}` 
      });
    }
    return next();
  };
}

export async function requireVerifiedBrand(req: Request, res: Response, next: NextFunction) {
  if (req.auth?.role !== "BRAND" || !req.auth.brandId) {
    return res.status(403).json({ status: "error", message: "Brand access only." });
  }

  const prisma = await getPrisma();
  const brand = await prisma.brand.findUnique({
    where: { id: req.auth.brandId },
    select: { verificationStatus: true }
  });

  if (!brand || brand.verificationStatus !== "VERIFIED") {
    return res.status(403).json({ 
      status: "error", 
      message: "Brand verification required. Please complete your profile verification to access this feature.",
      code: "VERIFICATION_REQUIRED"
    });
  }

  return next();
}


export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.auth?.role !== "ADMIN") {
    return res.status(403).json({
      status: "error",
      message: "Admin access only.",
    });
  }
  return next();
}
