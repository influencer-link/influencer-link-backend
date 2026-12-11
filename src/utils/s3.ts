import { S3Client, type S3ClientConfig } from "@aws-sdk/client-s3";
import { cloudConfig } from "./cloud.js";

const isS3 = cloudConfig.provider === "s3";

const s3ClientConfig: S3ClientConfig = {};

if (isS3 && cloudConfig.isConfigured) {
  if (cloudConfig.region) {
    s3ClientConfig.region = cloudConfig.region;
  }

  if (cloudConfig.accessKeyId && cloudConfig.secretAccessKey) {
    s3ClientConfig.credentials = {
      accessKeyId: cloudConfig.accessKeyId,
      secretAccessKey: cloudConfig.secretAccessKey,
    };
  }
}

export const s3Client = new S3Client(s3ClientConfig);

export const s3Config = {
  region: cloudConfig.region,
  bucket: cloudConfig.bucket,
  publicBaseUrl: cloudConfig.publicBaseUrl,
};
