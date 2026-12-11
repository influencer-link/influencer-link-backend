import nodemailer from "nodemailer";
import { envConfig } from "../utils/env.js";
import { logger } from "../utils/logger.js";

function canSendEmail() {
  return Boolean(envConfig.EMAIL_USER && envConfig.EMAIL_PASSWORD);
}

const transporter = canSendEmail()
  ? nodemailer.createTransport({
      host: "smtp.gmail.com",
      secure: true,
      auth: {
        user: envConfig.EMAIL_USER,
        pass: envConfig.EMAIL_PASSWORD,
      },
    })
  : null;

export async function sendInfluencerVerificationEmail(params: {
  to: string;
  otp: string;
}) {
  if (!transporter || !envConfig.EMAIL_USER) {
    logger.warn(
      "SMTP credentials are not fully configured; skipping verification email send.",
    );
    return;
  }

  const from = envConfig.EMAIL_USER;
  await transporter.sendMail({
    from,
    to: params.to,
    subject: "Verify your InfluenceHub account",
    text: `Welcome to InfluenceHub! Your OTP is ${params.otp}. It expires in 10 minutes.`,
    html: `
      <div style="font-family: Arial, sans-serif; line-height: 1.5;">
        <h2>Welcome to InfluenceHub</h2>
        <p>Use this OTP to verify your influencer account:</p>
        <h1 style="letter-spacing:2px;">${params.otp}</h1>
        <p>This OTP expires in 10 minutes.</p>
      </div>
    `,
  });
}

export async function sendBrandVerificationEmail(params: {
  to: string;
  otp: string;
}) {
  if (!transporter || !envConfig.EMAIL_USER) {
    logger.warn(
      "SMTP credentials are not fully configured; skipping verification email send.",
    );
    return;
  }
  console.log(params.otp)
  const from = envConfig.EMAIL_USER;
  await transporter.sendMail({
    from,
    to: params.to,
    subject: "Verify your InfluenceHub brand account",
    text: `Welcome to InfluenceHub! Your brand OTP is ${params.otp}. It expires in 10 minutes.`,
    html: `
      <div style="font-family: Arial, sans-serif; line-height: 1.5;">
        <h2>Welcome to InfluenceHub</h2>
        <p>Use this OTP to verify your brand account:</p>
        <h1 style="letter-spacing:2px;">${params.otp}</h1>
        <p>This OTP expires in 10 minutes.</p>
      </div>
    `,
  });
}

export async function sendInfluencerPasswordResetEmail(params: {
  to: string;
  otp: string;
}) {
  if (!transporter || !envConfig.EMAIL_USER) {
    logger.warn(
      "SMTP credentials are not fully configured; skipping password reset email send.",
    );
    return;
  }

  const from = envConfig.EMAIL_USER;
  await transporter.sendMail({
    from,
    to: params.to,
    subject: "Reset your InfluenceHub password",
    text: `Your password reset OTP is ${params.otp}. It expires in 10 minutes.`,
    html: `
      <div style="font-family: Arial, sans-serif; line-height: 1.5;">
        <h2>Password Recovery</h2>
        <p>Use this OTP to reset your influencer account password:</p>
        <h1 style="letter-spacing:2px;">${params.otp}</h1>
        <p>This OTP expires in 10 minutes. If you didn't request this, please ignore this email.</p>
      </div>
    `,
  });
}

export async function sendBrandTeamInviteEmail(params: {
  to: string;
  otp: string;
  brandName: string;
  role: string;
}) {
  if (!transporter || !envConfig.EMAIL_USER) {
    logger.warn(
      "SMTP credentials are not fully configured; skipping team invite email send.",
    );
    return;
  }

  const from = envConfig.EMAIL_USER;
  await transporter.sendMail({
    from,
    to: params.to,
    subject: `You're invited to join ${params.brandName} on InfluenceHub`,
    text: `You've been invited to join ${params.brandName} as ${params.role}. Use OTP ${params.otp} to accept this invitation. It expires in 24 hours.`,
    html: `
      <div style="font-family: Arial, sans-serif; line-height: 1.5;">
        <h2>Team Invitation</h2>
        <p>You've been invited to join <strong>${params.brandName}</strong> as <strong>${params.role}</strong> on InfluenceHub.</p>
        <p>Use this OTP to set your password and accept the invitation:</p>
        <h1 style="letter-spacing:2px;">${params.otp}</h1>
        <p>This OTP expires in 24 hours. If you didn't expect this invitation, please ignore this email.</p>
      </div>
    `,
  });
}

export async function sendBrandPasswordResetEmail(params: {
  to: string;
  otp: string;
}) {
  if (!transporter || !envConfig.EMAIL_USER) {
    logger.warn(
      "SMTP credentials are not fully configured; skipping password reset email send.",
    );
    return;
  }

  const from = envConfig.EMAIL_USER;
  await transporter.sendMail({
    from,
    to: params.to,
    subject: "Reset your InfluenceHub brand password",
    text: `Your brand password reset OTP is ${params.otp}. It expires in 10 minutes.`,
    html: `
      <div style="font-family: Arial, sans-serif; line-height: 1.5;">
        <h2>Password Recovery</h2>
        <p>Use this OTP to reset your brand account password:</p>
        <h1 style="letter-spacing:2px;">${params.otp}</h1>
        <p>This OTP expires in 10 minutes. If you didn't request this, please ignore this email.</p>
      </div>
    `,
  });
}
