import { randomUUID } from "node:crypto";
import { v2 as cloudinary } from "cloudinary";
import { envConfig } from "./env.js";

export type CloudinaryResourceType = "image" | "video" | "raw" | "auto";

function isCloudinaryConfigured() {
  return Boolean(
    envConfig.CLOUDINARY_CLOUD_NAME &&
      envConfig.CLOUDINARY_API_KEY &&
      envConfig.CLOUDINARY_API_SECRET,
  );
}

export function assertCloudinaryConfigured() {
  if (!isCloudinaryConfigured()) {
    throw new Error("Cloudinary is not configured in environment.");
  }
}

function resolveResourceTypeFromMime(mimeType: string): CloudinaryResourceType {
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType.startsWith("video/")) return "video";
  return "raw";
}

export async function uploadBufferToCloudinary(params: {
  buffer: Buffer;
  mimeType: string;
  folder: string;
  publicIdPrefix?: string;
}) {
  assertCloudinaryConfigured();
  const cloudName = envConfig.CLOUDINARY_CLOUD_NAME;
  const apiKey = envConfig.CLOUDINARY_API_KEY;
  const apiSecret = envConfig.CLOUDINARY_API_SECRET;

  if (!cloudName || !apiKey || !apiSecret) {
    throw new Error("Cloudinary is not configured in environment.");
  }

  cloudinary.config({
    cloud_name: cloudName,
    api_key: apiKey,
    api_secret: apiSecret,
  });

  const resourceType = resolveResourceTypeFromMime(params.mimeType);
  const publicId = `${params.publicIdPrefix ?? "asset"}_${randomUUID()}`;

  const uploadResult = await new Promise<{
    secure_url: string;
    bytes: number;
    format?: string;
  }>((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: params.folder,
        resource_type: resourceType,
        public_id: publicId,
        overwrite: false,
      },
      (error, result) => {
        if (error || !result?.secure_url) {
          reject(error ?? new Error("Cloudinary upload failed."));
          return;
        }
        resolve({
          secure_url: result.secure_url,
          bytes: result.bytes ?? 0,
          format: result.format,
        });
      },
    );
    stream.end(params.buffer);
  });

  return {
    secureUrl: uploadResult.secure_url,
    bytes: uploadResult.bytes,
    format: uploadResult.format ?? null,
    resourceType,
  };
}

export async function uploadDataUriToCloudinary(params: {
  dataUri: string;
  folder: string;
  publicIdPrefix?: string;
}) {
  const match = params.dataUri.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) {
    throw new Error("Invalid Data URI format.");
  }

  const mimeType = match[1]!;
  const base64Data = match[2]!;
  const buffer = Buffer.from(base64Data, "base64");

  return uploadBufferToCloudinary({
    buffer,
    mimeType,
    folder: params.folder,
    ...(params.publicIdPrefix !== undefined ? { publicIdPrefix: params.publicIdPrefix } : {}),
  });
}
