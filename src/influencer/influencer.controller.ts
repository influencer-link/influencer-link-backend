import type { Request, Response } from "express";
import bcrypt from "bcrypt";
import { envConfig } from "../utils/env.js";
import {
  sendInfluencerVerificationEmail,
  sendInfluencerPasswordResetEmail,
} from "../utils/mail.js";
import { logger } from "../utils/logger.js";
import { signInfluencerAccessToken } from "../utils/jwt.js";
import { getPrisma } from "../utils/prisma.js";
import * as influencerService from "./influencer.service.js";
import {
  influencerRegistrationSchema,
  resendSchema,
  verifyOtpSchema,
  loginSchema,
  changePasswordSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
} from "./influencer.schema.js";

export const register = async (req: Request, res: Response) => {
  const parsed = influencerRegistrationSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid request payload.",
      details: parsed.error.flatten(),
    });
  }

  const payload = parsed.data;
  const normalizedEmail = payload.email.toLowerCase().trim();
  const username = payload.username?.trim().toLowerCase();

  const existingUser = await influencerService.findUserByEmail(normalizedEmail);

  if (existingUser) {
    return res.status(409).json({
      status: "error",
      message: "An account with this email already exists.",
    });
  }

  if (username) {
    const existingUsername =
      await influencerService.findInfluencerByUsername(username);
    if (existingUsername) {
      return res.status(409).json({
        status: "error",
        message: "Username is already taken.",
      });
    }
  }

  const passwordHash = await bcrypt.hash(payload.password, 12);
  const otp = influencerService.generateEmailOtp();
  const otpHash = influencerService.getOtpHash(otp);
  const otpExpiresAt = new Date(Date.now() + 1000 * 60 * 10);

  await influencerService.upsertSignupOtp({
    email: normalizedEmail,
    otpHash,
    otpExpiresAt,
    payload: {
      ...(payload.displayName ? { displayName: payload.displayName } : {}),
      ...(username ? { username } : {}),
      passwordHash,
      termsAccepted: payload.termsAccepted,
    },
  });

  let verificationEmailSent = false;
  if (envConfig.SEND_OTP_EMAIL_ON_REGISTER) {
    try {
      await sendInfluencerVerificationEmail({
        to: normalizedEmail,
        otp,
      });
      verificationEmailSent = true;
    } catch (error) {
      logger.error(
        { error, email: normalizedEmail },
        "Failed to send influencer verification email.",
      );
    }
  }

  return res.status(201).json({
    status: "success",
    message: verificationEmailSent
      ? "OTP sent. Verify email to complete signup."
      : "OTP generated. OTP email is disabled in env; use returned OTP for testing.",
    data: {
      email: normalizedEmail,
      ...(username ? { username } : {}),
      verificationEmailSent,
      ...(envConfig.DEBUG || !envConfig.SEND_OTP_EMAIL_ON_REGISTER
        ? { debugOtp: otp }
        : {}),
    },
  });
};

export const login = async (req: Request, res: Response) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid request payload.",
      details: parsed.error.flatten(),
    });
  }

  const email = parsed.data.email.toLowerCase().trim();
  const user = await influencerService.findUserByEmail(email);

  if (
    !user ||
    !user.passwordHash ||
    !(await bcrypt.compare(parsed.data.password, user.passwordHash))
  ) {
    return res.status(401).json({
      status: "error",
      message: "Invalid email or password.",
    });
  }

  if (user.status === "SUSPENDED") {
    return res
      .status(403)
      .json({
        status: "error",
        message: "Account is suspended. Contact support.",
      });
  }
  if (user.status === "DELETED") {
    return res
      .status(403)
      .json({ status: "error", message: "Account not found." });
  }

  if (!user.influencerProfile) {
    return res.status(403).json({
      status: "error",
      message: "Influencer profile is missing for this account.",
    });
  }

  const prisma = await getPrisma();
  const onboarding = await influencerService.getInfluencerOnboardingState(
    prisma,
    user,
  );
  const token = signInfluencerAccessToken({
    id: user.id,
    email: user.email,
  });

  return res.status(200).json({
    status: "success",
    message: "Signed in successfully.",
    data: {
      token,
      user: {
        id: user.id,
        email: user.email,
        status: user.status,
      },
      onboarding,
    },
  });
};

export const changePassword = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid request payload.",
      details: parsed.error.flatten(),
    });
  }

  const prisma = await getPrisma();
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      passwordHash: true,
    },
  });

  if (!user) {
    return res
      .status(404)
      .json({ status: "error", message: "Influencer account not found." });
  }

  if (!user.passwordHash) {
    return res.status(400).json({
      status: "error",
      message: "Password login is not configured for this account.",
    });
  }

  const isValid = await bcrypt.compare(
    parsed.data.currentPassword,
    user.passwordHash,
  );
  if (!isValid) {
    return res.status(401).json({
      status: "error",
      message: "Current password is incorrect.",
    });
  }

  const nextHash = await bcrypt.hash(parsed.data.newPassword, 12);
  await prisma.user.update({
    where: { id: userId },
    data: { passwordHash: nextHash },
  });

  return res.status(200).json({
    status: "success",
    message: "Password updated successfully.",
  });
};

export const deactivateMe = async (req: Request, res: Response) => {
  const userId = req.auth!.userId;
  const prisma = await getPrisma();

  await prisma.$transaction([
    prisma.user.update({
      where: { id: userId },
      data: {
        status: "DELETED",
        email: `deleted+${userId}@influencehub.local`,
        passwordHash: null,
      },
    }),
    prisma.socialAccount.updateMany({
      where: { userId },
      data: { status: "REVOKED" },
    }),
  ]);

  return res.status(200).json({
    status: "success",
    message: "Account deactivated.",
  });
};

export const verifyEmail = async (req: Request, res: Response) => {
  const parsed = verifyOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid request payload.",
      details: parsed.error.flatten(),
    });
  }

  const email = parsed.data.email.toLowerCase().trim();
  let refreshed;
  try {
    refreshed = await influencerService.registerInfluencerAfterOtp({
      email,
      otp: parsed.data.otp,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Invalid email or OTP.";
    const statusCode = message.includes("already exists")
      ? 409
      : message.includes("expired")
        ? 410
        : 400;
    return res.status(statusCode).json({ status: "error", message });
  }

  if (!refreshed?.influencerProfile) {
    return res.status(500).json({
      status: "error",
      message: "Verification succeeded but profile could not be loaded.",
    });
  }

  const prisma = await getPrisma();
  const onboarding = await influencerService.getInfluencerOnboardingState(
    prisma,
    refreshed,
  );
  const token = signInfluencerAccessToken({
    id: refreshed.id,
    email: refreshed.email,
  });

  return res.status(200).json({
    status: "success",
    message: "Signup completed successfully.",
    data: {
      userId: refreshed.id,
      email: refreshed.email,
      token,
      onboarding,
    },
  });
};

export const resendVerification = async (req: Request, res: Response) => {
  const parsed = resendSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid request payload.",
      details: parsed.error.flatten(),
    });
  }

  const email = parsed.data.email.toLowerCase().trim();
  const pending = await influencerService.findSignupOtpByEmail(email);
  if (!pending) {
    return res.status(404).json({
      status: "error",
      message: "No pending signup found for this email.",
    });
  }

  const otp = influencerService.generateEmailOtp();
  const otpHash = influencerService.getOtpHash(otp);
  const otpExpiresAt = new Date(Date.now() + 1000 * 60 * 10);
  await influencerService.upsertSignupOtp({
    email,
    otpHash,
    otpExpiresAt,
    payload: pending.payload as {
      displayName?: string;
      username?: string;
      passwordHash: string;
      termsAccepted: boolean;
    },
  });

  let verificationEmailSent = false;
  if (envConfig.SEND_OTP_EMAIL_ON_REGISTER) {
    try {
      await sendInfluencerVerificationEmail({
        to: email,
        otp,
      });
      verificationEmailSent = true;
    } catch (error) {
      logger.error(
        { error, email },
        "Failed to resend influencer verification email.",
      );
    }
  }

  return res.status(200).json({
    status: "success",
    message: verificationEmailSent
      ? "Verification email sent."
      : "OTP generated. Email is disabled in env; use debugOtp for testing.",
    data: {
      email,
      verificationEmailSent,
      ...(envConfig.DEBUG || !envConfig.SEND_OTP_EMAIL_ON_REGISTER
        ? { debugOtp: otp }
        : {}),
    },
  });
};

export const forgotPassword = async (req: Request, res: Response) => {
  const parsed = forgotPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid request payload.",
      details: parsed.error.flatten(),
    });
  }

  const email = parsed.data.email.toLowerCase().trim();
  const user = await influencerService.findUserByEmail(email);
  if (!user) {
    return res.status(200).json({
      status: "success",
      message:
        "If an account exists with this email, a reset OTP has been sent.",
    });
  }

  const otp = influencerService.generateEmailOtp();
  const otpHash = influencerService.getOtpHash(otp);
  const otpExpiresAt = new Date(Date.now() + 1000 * 60 * 10);

  await influencerService.upsertSignupOtp({
    email,
    otpHash,
    otpExpiresAt,
    payload: { role: "INFLUENCER", type: "PASSWORD_RESET" },
  });

  let resetEmailSent = false;
  if (envConfig.SEND_OTP_EMAIL_ON_REGISTER) {
    try {
      await sendInfluencerPasswordResetEmail({ to: email, otp });
      resetEmailSent = true;
    } catch (error) {
      logger.error(
        { error, email },
        "Failed to send influencer password reset email.",
      );
    }
  }

  return res.status(200).json({
    status: "success",
    message: resetEmailSent
      ? "Password reset OTP sent."
      : "OTP generated. Email is disabled in env; use debugOtp for testing.",
    data: {
      email,
      resetEmailSent,
      ...(envConfig.DEBUG || !envConfig.SEND_OTP_EMAIL_ON_REGISTER
        ? { debugOtp: otp }
        : {}),
    },
  });
};

export const resetPassword = async (req: Request, res: Response) => {
  const parsed = resetPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      status: "error",
      message: "Invalid request payload.",
      details: parsed.error.flatten(),
    });
  }

  const email = parsed.data.email.toLowerCase().trim();
  const otpHash = influencerService.getOtpHash(parsed.data.otp);

  const pending = await influencerService.findSignupOtpByEmail(email);
  if (!pending) {
    return res
      .status(400)
      .json({ status: "error", message: "Invalid or expired OTP." });
  }

  if (pending.otpExpiresAt.getTime() < Date.now()) {
    return res
      .status(410)
      .json({ status: "error", message: "OTP has expired." });
  }

  if (pending.otpHash !== otpHash) {
    return res.status(400).json({ status: "error", message: "Invalid OTP." });
  }

  const payload = pending.payload as { type?: string };
  if (payload.type !== "PASSWORD_RESET") {
    return res
      .status(400)
      .json({ status: "error", message: "Invalid OTP type." });
  }

  const passwordHash = await bcrypt.hash(parsed.data.newPassword, 12);
  await influencerService.updateInfluencerPassword(email, passwordHash);
  await (await getPrisma()).signupOtp.delete({ where: { email } });

  return res.status(200).json({
    status: "success",
    message:
      "Password reset successfully. You can now login with your new password.",
  });
};
