import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

const cookieName = "desk_admin_session";
const configuredPassword = () => process.env.ADMIN_PASSWORD;

/**
 * A year, because the kiosk iPad is the main holder of this cookie: it signs in
 * once and is then left alone, and it needs the session for its TV, playback,
 * task and habit controls. A week-long session quietly broke all of those every
 * seventh day.
 */
export const SESSION_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

export function isPasswordConfigured() { return Boolean(configuredPassword()); }

const digest = (value: string) => createHash("sha256").update(value).digest();

/** Compared as fixed-length digests so the check takes the same time however much of the guess is right. */
export function isValidPassword(password: string) {
  const expected = configuredPassword();
  return Boolean(expected) && timingSafeEqual(digest(password), digest(expected!));
}

/**
 * The key that signs session cookies.
 *
 * The admin password is part of it, so changing ADMIN_PASSWORD signs every
 * existing session out. AUTH_SECRET is mixed in when set, so a session cannot be
 * forged by someone who only knows the password's hash. The cookie used to hold
 * the literal word "authenticated", which anyone could set by hand to get in.
 */
const signingKey = () => digest(`desk-admin-session\0${process.env.AUTH_SECRET ?? ""}\0${configuredPassword() ?? ""}`);
const sign = (payload: string) => createHmac("sha256", signingKey()).update(payload).digest("base64url");

/** `<expiresAtMs>.<nonce>.<signature>` */
function createSessionToken(now = Date.now()): string {
  const payload = `${now + SESSION_MAX_AGE_SECONDS * 1000}.${randomBytes(12).toString("base64url")}`;
  return `${payload}.${sign(payload)}`;
}

function isValidSessionToken(token: string | undefined, now = Date.now()): boolean {
  if (!token || !isPasswordConfigured()) return false;
  const lastDot = token.lastIndexOf(".");
  if (lastDot <= 0) return false;
  const payload = token.slice(0, lastDot);
  const given = Buffer.from(token.slice(lastDot + 1));
  const expected = Buffer.from(sign(payload));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false;
  const expiresAt = Number(payload.split(".")[0]);
  return Number.isFinite(expiresAt) && expiresAt > now;
}

export async function isAdminAuthenticated() { return isValidSessionToken((await cookies()).get(cookieName)?.value); }

/**
 * The 401 to return when a password is set and the request carries no valid
 * session, or null to carry on. Without a password the whole app is open, which
 * is how local development runs.
 */
export async function requireAdmin(): Promise<Response | null> {
  if (!isPasswordConfigured() || (await isAdminAuthenticated())) return null;
  return Response.json({ error: "Authentication required" }, { status: 401 });
}

const secureFlag = () => (process.env.NODE_ENV === "production" ? "; Secure" : "");
export const sessionCookieHeader = () => `${cookieName}=${createSessionToken()}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE_SECONDS}${secureFlag()}`;
export const clearedSessionCookieHeader = () => `${cookieName}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag()}`;

/**
 * Failed-login throttle, per client address and held in memory.
 *
 * The rightmost X-Forwarded-For entry is the one Coolify's proxy appended from
 * the connection it actually received; anything to its left came from the
 * client and could be made up. A restart clears the counts, which is fine: this
 * only has to make guessing slow, not be a ledger.
 */
const MAX_FAILURES = 10;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;
const failures = new Map<string, number[]>();

export function clientAddress(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",").map((part) => part.trim()).filter(Boolean);
  return forwarded?.at(-1) ?? request.headers.get("x-real-ip") ?? "unknown";
}

const recentFailures = (address: string, now: number) => (failures.get(address) ?? []).filter((at) => now - at < FAILURE_WINDOW_MS);

/** Seconds until another attempt is allowed, or 0 if the address may try now. */
export function loginRetryAfterSeconds(address: string, now = Date.now()): number {
  const recent = recentFailures(address, now);
  if (recent.length < MAX_FAILURES) return 0;
  return Math.ceil((recent[0] + FAILURE_WINDOW_MS - now) / 1000);
}

export function recordLoginFailure(address: string, now = Date.now()) {
  failures.set(address, [...recentFailures(address, now), now]);
  // Bounded so a flood of distinct addresses cannot grow this without limit.
  if (failures.size > 1000) failures.delete(failures.keys().next().value!);
}

export function clearLoginFailures(address: string) { failures.delete(address); }
