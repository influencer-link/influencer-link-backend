import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const envBoolean = z.preprocess((value) => {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value === 1;
  if (typeof value !== "string") return value;

  const normalized = value.trim().toLowerCase();
  if (["true", "1", "yes", "on"].includes(normalized)) return true;
  if (["false", "0", "no", "off", ""].includes(normalized)) return false;
  return value;
}, z.boolean());

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  DEBUG: envBoolean.default(false),
  SEND_OTP_EMAIL_ON_REGISTER: envBoolean.default(false),
  PORT: z.coerce.number().int().positive().default(8000),
  APP_URL: z.string().url().default("http://localhost:3000"),
  FRONTEND_URL: z.string().url().optional(),
  DATABASE_URL: z
    .string()
    .min(1)
    .default("postgresql://postgres:postgres@localhost:5432/influencehub"),
  JWT_SECRET: z
    .string()
    .min(1)
    .default("dev-only-insecure-jwt-secret-change-in-production"),
  EMAIL_USER: z.string().email().optional(),
  EMAIL_PASSWORD: z.string().min(1).optional(),
  META_APP_ID: z.string().min(1).default("replace-with-meta-app-id"),
  META_APP_SECRET: z.string().min(1).default("replace-with-meta-app-secret"),
  META_REDIRECT_URI: z
    .string()
    .url()
    .default("http://localhost:8000/api/social/meta/callback"),
  META_WEB_REDIRECT_URI: z.string().url().optional(),
  META_APP_REDIRECT_URI: z.string().url().optional(),
  META_ALLOWED_REDIRECT_URIS: z.string().default(""),
  META_API_VERSION: z.string().default("v27.0"),
  META_SCOPES: z
    .string()
    .default(
      "pages_show_list,pages_read_engagement,pages_read_user_content,read_insights,instagram_basic,instagram_manage_insights,business_management",
    ),
  GOOGLE_CLIENT_ID: z.string().min(1).default("replace-with-google-client-id"),
  GOOGLE_CLIENT_SECRET: z
    .string()
    .min(1)
    .default("replace-with-google-client-secret"),
  GOOGLE_REDIRECT_URI: z
    .string()
    .url()
    .default("http://localhost:8000/api/social/youtube/callback"),
  GOOGLE_WEB_REDIRECT_URI: z.string().url().optional(),
  GOOGLE_APP_REDIRECT_URI: z.string().url().optional(),
  GOOGLE_ALLOWED_REDIRECT_URIS: z.string().default(""),
  GOOGLE_SCOPES: z
    .string()
    .default(
      "openid,email,profile,https://www.googleapis.com/auth/youtube.readonly,https://www.googleapis.com/auth/yt-analytics.readonly",
    ),
  AWS_REGION: z.string().min(1).optional(),
  AWS_ACCESS_KEY_ID: z.string().min(1).optional(),
  AWS_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  AWS_S3_BUCKET: z.string().min(1).optional(),
  AWS_S3_PUBLIC_BASE_URL: z.string().url().optional(),
  CLOUDINARY_CLOUD_NAME: z.string().min(1).optional(),
  CLOUDINARY_API_KEY: z.string().min(1).optional(),
  CLOUDINARY_API_SECRET: z.string().min(1).optional(),
  OCI_QUEUE_ENDPOINT: z.string().url().optional(),
  OCI_QUEUE_ID: z.string().min(1).optional(),
  OCI_TENANCY_OCID: z.string().min(1).optional(),
  OCI_USER_OCID: z.string().min(1).optional(),
  OCI_FINGERPRINT: z.string().min(1).optional(),
  OCI_PRIVATE_KEY: z.string().min(1).optional(),
  OCI_PRIVATE_KEY_PATH: z.string().min(1).optional(),
});

export const envConfig = envSchema.parse(process.env);
