import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { callbackUrl, consoleUrl, platform, STATE_COOKIE } from "@/lib/api";

export async function GET() {
  const state = randomBytes(24).toString("base64url");
  try {
    const { url } = await platform<{ url: string }>(
      `/v1/auth/url?redirect_uri=${encodeURIComponent(callbackUrl)}&state=${state}`,
    );
    const response = NextResponse.redirect(url);
    // Checked on return, so a sign-in started elsewhere cannot be finished here.
    response.cookies.set(STATE_COOKIE, state, { httpOnly: true, sameSite: "lax", path: "/auth", maxAge: 600, secure: consoleUrl.startsWith("https") });
    return response;
  } catch {
    return NextResponse.redirect(`${consoleUrl}/login?reason=unreachable`);
  }
}
