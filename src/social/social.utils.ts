import { createHmac, randomBytes } from "node:crypto";
import { envConfig } from "../utils/env.js";

// ---------------------------------------------------------------------------
// HMAC-signed OAuth state — no DB row needed on /start
// ---------------------------------------------------------------------------

type OAuthStatePayload = {
  userId: string;
  provider: string;
  redirectUri: string;
  redirectAfter: string;
  nonce: string;
  iat: number;
};

const STATE_TTL_MS = 15 * 60 * 1000; // 15 minutes

function hmacSign(data: string): string {
  return createHmac("sha256", envConfig.JWT_SECRET).update(data).digest("hex");
}

export function encodeState(payload: Omit<OAuthStatePayload, "nonce" | "iat">) {
  const full: OAuthStatePayload = {
    ...payload,
    nonce: randomBytes(16).toString("hex"),
    iat: Date.now(),
  };
  const json = JSON.stringify(full);
  const encoded = Buffer.from(json).toString("base64url");
  const signature = hmacSign(encoded);
  return `${encoded}.${signature}`;
}

export function decodeState(state: string): OAuthStatePayload | null {
  try {
    const dotIndex = state.lastIndexOf(".");
    if (dotIndex === -1) return null;

    const encoded = state.slice(0, dotIndex);
    const signature = state.slice(dotIndex + 1);

    const expectedSignature = hmacSign(encoded);
    if (signature !== expectedSignature) return null;

    const json = Buffer.from(encoded, "base64url").toString("utf-8");
    const payload = JSON.parse(json) as OAuthStatePayload;

    // Check expiry
    if (Date.now() - payload.iat > STATE_TTL_MS) return null;

    return payload;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Generic HTTP helpers
// ---------------------------------------------------------------------------

export async function fetchJson<T>(url: string) {
  const response = await fetch(url);
  const data = (await response.json()) as T & {
    error?: {
      message?: string;
      code?: number;
      type?: string;
    };
  };

  if (!response.ok || data.error) {
    const message =
      data.error?.message ||
      `Request failed with status ${response.status}.`;
    throw new Error(message);
  }

  return data as T;
}


export async function fetchJsonWithInit<T>(url: string, init: RequestInit) {
  const response = await fetch(url, init);

  const rawBody = await response.text();

  let data: (T & {
    error?: {
      message?: string;
      code?: number;
      type?: string;
      errors?: Array<{
        message?: string;
        reason?: string;
      }>;
    };
    error_description?: string;
  }) | null = null;

  try {
    data = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    throw new Error(
      `Invalid JSON response (${response.status}): ${rawBody.slice(0, 500)}`,
    );
  }

  if (!response.ok || data?.error) {
    const message =
      data?.error?.message ||
      data?.error_description ||
      `Request failed with status ${response.status}.`;

    throw new Error(
      `${message} (HTTP ${response.status})`,
    );
  }

  if (!data) {
    throw new Error(`Empty API response (HTTP ${response.status}).`);
  }

  return data as T;
}


// ---------------------------------------------------------------------------
// Redirect URI resolution
// ---------------------------------------------------------------------------

function parseAllowedRedirectUris(csv: string, fallback: string) {
  const parsed = csv
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

  if (!parsed.includes(fallback)) {
    parsed.push(fallback);
  }

  return parsed;
}

export function resolveRedirectUri(
  requestedRedirectUri: unknown,
  defaultRedirectUri: string,
  allowedRedirectUrisCsv: string,
) {
  if (typeof requestedRedirectUri !== "string" || !requestedRedirectUri.trim()) {
    return defaultRedirectUri;
  }

  const redirectUri = requestedRedirectUri.trim();
  let normalized: URL;
  try {
    normalized = new URL(redirectUri);
  } catch {
    throw new Error("Invalid redirectUri format.");
  }

  const allowed = parseAllowedRedirectUris(
    allowedRedirectUrisCsv,
    defaultRedirectUri,
  );
  if (!allowed.includes(normalized.toString())) {
    throw new Error("redirectUri is not allowed.");
  }

  return normalized.toString();
}

export function getAllowedRedirectUris(
  defaultRedirectUri: string,
  allowedRedirectUrisCsv: string,
) {
  return parseAllowedRedirectUris(allowedRedirectUrisCsv, defaultRedirectUri);
}

type DeviceRedirectConfig = {
  defaultRedirectUri: string;
  webRedirectUri: string | undefined;
  appRedirectUri: string | undefined;
  allowedRedirectUrisCsv: string;
};

export function resolveRedirectUriByDevice(
  requestedDevice: unknown,
  config: DeviceRedirectConfig,
) {
  const device =
    typeof requestedDevice === "string" ? requestedDevice.trim().toLowerCase() : "";

  if (!device) {
    return config.defaultRedirectUri;
  }

  if (device !== "web" && device !== "app") {
    throw new Error("Invalid device. Allowed values: web, app.");
  }

  const candidate =
    device === "web" ? config.webRedirectUri : config.appRedirectUri;

  // Gracefully fall back to the default redirect URI when a
  // device-specific URI is not configured yet.
  if (!candidate) {
    return resolveRedirectUri(
      config.defaultRedirectUri,
      config.defaultRedirectUri,
      config.allowedRedirectUrisCsv,
    );
  }

  return resolveRedirectUri(
    candidate,
    config.defaultRedirectUri,
    config.allowedRedirectUrisCsv,
  );
}
