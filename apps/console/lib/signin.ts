import { NextResponse, type NextRequest } from "next/server";
import { consoleUrl as siteUrl, platform, PlatformError, SESSION_COOKIE } from "@/lib/api";

/** The ways the console can sign people in on its own page, as the platform reports them. Empty: use the hosted page. */
export type SignInMethod = "google" | "github" | "code" | "password";

export async function signInMethods(): Promise<SignInMethod[]> {
  try {
    return (await platform<{ methods?: SignInMethod[] }>("/v1/auth/methods")).methods ?? [];
  } catch {
    return [];
  }
}

const refuse = (status: number, code: string, message: string) => NextResponse.json({ code, message }, { status });

/** Recent sign-in tries per visitor address. Kept in memory: enough for one small site; the platform limits per email too. */
const recent = new Map<string, number[]>();
const WINDOW = 15 * 60 * 1000;
const MAX = 30;

/**
 * Reads a sign-in form sent by this site's own page. Refuses forms posted from other sites, so
 * nobody can be signed in to an account that is not theirs, and visitors who try too often.
 */
export async function readForm(request: NextRequest): Promise<Record<string, string> | NextResponse> {
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(siteUrl).origin) return refuse(403, "forbidden", "This form must be sent from the sign-in page.");
  const who = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const now = Date.now();
  const times = (recent.get(who) ?? []).filter((at) => now - at < WINDOW);
  if (times.length >= MAX) return refuse(429, "too_many_attempts", "Too many attempts. Wait 15 minutes and try again.");
  recent.set(who, [...times, now]);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return refuse(400, "bad_request", "The form could not be read. Please try again.");
  return Object.fromEntries(Object.entries(body).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

/** Sends a sign-in step to the platform. On success with a session, sets the cookie the console reads. */
export async function signInStep(path: string, fields: Record<string, string>): Promise<NextResponse> {
  try {
    const result = await platform<{ token?: string; expires_at?: string }>(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(fields),
    });
    const response = NextResponse.json({ ok: true });
    if (result.token && result.expires_at) {
      response.cookies.set(SESSION_COOKIE, result.token, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        expires: new Date(result.expires_at),
        secure: siteUrl.startsWith("https"),
      });
    }
    return response;
  } catch (err) {
    if (err instanceof PlatformError && err.status < 500) return refuse(err.status, err.code, err.message);
    return refuse(503, "unreachable", "The platform service is not answering. Try again in a moment.");
  }
}
