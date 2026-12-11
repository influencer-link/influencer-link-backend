import { envConfig } from "./env.js";

export type CloudProvider = "s3";

export type CloudConfig = {
  provider: CloudProvider;
  region?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  bucket?: string;
  publicBaseUrl?: string;
  isConfigured: boolean;
};

export const cloudConfig: CloudConfig = {
  provider: "s3",
  ...(envConfig.AWS_REGION ? { region: envConfig.AWS_REGION } : {}),
  ...(envConfig.AWS_ACCESS_KEY_ID
    ? { accessKeyId: envConfig.AWS_ACCESS_KEY_ID }
    : {}),
  ...(envConfig.AWS_SECRET_ACCESS_KEY
    ? { secretAccessKey: envConfig.AWS_SECRET_ACCESS_KEY }
    : {}),
  ...(envConfig.AWS_S3_BUCKET ? { bucket: envConfig.AWS_S3_BUCKET } : {}),
  ...(envConfig.AWS_S3_PUBLIC_BASE_URL
    ? { publicBaseUrl: envConfig.AWS_S3_PUBLIC_BASE_URL }
    : {}),
  isConfigured:
    Boolean(envConfig.AWS_REGION) &&
    Boolean(envConfig.AWS_ACCESS_KEY_ID) &&
    Boolean(envConfig.AWS_SECRET_ACCESS_KEY) &&
    Boolean(envConfig.AWS_S3_BUCKET),
};
