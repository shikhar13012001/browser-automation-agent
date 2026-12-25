import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const COOKIE_NAME = "intent_agent_auth";
export const SESSION_SECONDS = 60 * 60 * 24 * 14;

// Hashing first makes both sides the same length, so the comparison gives nothing away by its timing.
export function same(a: string, b: string): boolean {
  const digest = (s: string) => createHmac("sha256", "compare").update(s).digest();
  return timingSafeEqual(digest(a), digest(b));
}

const sign = (text: string, secret: string) => createHmac("sha256", secret).update(`session:${text}`).digest("base64url");

// The cookie proves that someone knew the password; it does not contain it. It ends by itself, and changing
// DASHBOARD_SECRET ends all of them.
export function newSession(secret: string, now = Date.now()): string {
  const text = `${Math.floor(now / 1000) + SESSION_SECONDS}.${randomBytes(9).toString("base64url")}`;
  return `${text}.${sign(text, secret)}`;
}

export function validSession(cookie: string | undefined, secret: string, now = Date.now()): boolean {
  const [ends, id, signature, more] = cookie?.split(".") ?? [];
  if (!ends || !id || !signature || more !== undefined || !same(signature, sign(`${ends}.${id}`, secret))) return false;
  return Number(ends) * 1000 > now;
}
