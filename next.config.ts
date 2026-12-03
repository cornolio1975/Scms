import type { NextConfig } from "next";

const publicSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
const publicSupabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

function publishableAlias() {
  const key = process.env.SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!key || publicSupabaseKey) return undefined;
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) return key;
  const jwt = key.split(".");
  if (jwt.length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(jwt[1], "base64url").toString("utf8"));
      if (payload.role === "anon") return key;
    } catch {
      // A malformed JWT cannot be used as the browser key.
    }
  }
  throw new Error("SUPABASE_PUBLISHABLE_KEY must be a publishable or legacy anon key.");
}

const publishableKey = publishableAlias();
const nextConfig: NextConfig = {
  output: process.env.SCMS_STANDALONE === "1" ? "standalone" : undefined,
  poweredByHeader: false,
  env: {
    ...(publicSupabaseUrl && {
      NEXT_PUBLIC_SUPABASE_URL: publicSupabaseUrl.trim(),
    }),
    ...(publishableKey && {
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publishableKey,
    }),
  },
};

export default nextConfig;
