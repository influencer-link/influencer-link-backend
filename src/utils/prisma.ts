import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { Pool } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
 
declare global {
  // eslint-disable-next-line no-var
  var __prisma__: PrismaClient | undefined;
}
 
/** Supabase / pooled URLs use TLS; Node's default CA verification often fails on hosts like Render with "self-signed certificate in certificate chain". */
function poolConfig(connectionString: string) {
  const usesTls =
    /\bsslmode=(require|verify-ca|verify-full|no-verify)\b/i.test(connectionString) ||
    /\.(supabase\.com|aivencloud\.com)\b/i.test(connectionString);
 
  if (!usesTls) {
    return { connectionString };
  }
 
  const rejectUnauthorized =
    process.env.DATABASE_SSL_REJECT_UNAUTHORIZED === "true";
 
  // Strip sslmode from the URL when rejectUnauthorized is false so pg-connection-string
  // does not override ssl: { rejectUnauthorized: false } with strict CA verification.
  let sanitizedUrl = connectionString;
  if (!rejectUnauthorized) {
    try {
      const parsed = new URL(connectionString);
      parsed.searchParams.delete("sslmode");
      sanitizedUrl = parsed.toString();
    } catch {
      sanitizedUrl = connectionString.replace(/([?&])sslmode=[^&]*&?/i, "$1").replace(/[?&]$/, "");
    }
  }
 
  return {
    connectionString: sanitizedUrl,
    ssl: rejectUnauthorized ? { rejectUnauthorized: true } : { rejectUnauthorized: false },
  };
}
 
export async function getPrisma() {
  // 1. Return cached instance if it exists (for hot-reloading)
  if (globalThis.__prisma__) return globalThis.__prisma__;
 
  const datasourceUrl = process.env.DATABASE_URL?.trim();
  if (!datasourceUrl) {
    throw new Error("DATABASE_URL is required to initialize PrismaClient.");
  }
 
  // 2. Create a PostgreSQL connection pool with optimized settings for Supabase
  const pool = new Pool({
    ...poolConfig(datasourceUrl),
    max: 10,
    connectionTimeoutMillis: 15000,
    idleTimeoutMillis: 30000,
  });
 
  // 3. Wrap the pool in Prisma's Driver Adapter
  const adapter = new PrismaPg(pool);
 
  // 4. Pass the adapter into the PrismaClient constructor (Prisma 7 requirement)
  const prisma = new PrismaClient({ adapter });
 
  // 5. Cache the instance in development
  if (process.env.NODE_ENV !== "production") {
    globalThis.__prisma__ = prisma;
  }
 
  return prisma;
}
 
 