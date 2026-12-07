import { NextResponse, type NextRequest } from "next/server";
import { callbackUrl, consoleUrl, platform, SESSION_COOKIE, STATE_COOKIE } from "@/lib/api";

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const state = request.nextUrl.searchParams.get("state");
  const expected = request.cookies.get(STATE_COOKIE)?.value;
  if (!code || !state || !expected || state !== expected) {
    return NextResponse.redirect(`${consoleUrl}/login?reason=state`);
  }
  try {
    const session = await platform<{ token: string; expires_at: string }>("/v1/auth/exchange", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, redirect_uri: callbackUrl }),
    });
    const response = NextResponse.redirect(`${consoleUrl}/`);
    response.cookies.set(SESSION_COOKIE, session.token, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      expires: new Date(session.expires_at),
      secure: consoleUrl.startsWith("https"),
    });
    response.cookies.delete({ name: STATE_COOKIE, path: "/auth" });
    return response;
  } catch {
    return NextResponse.redirect(`${consoleUrl}/login?reason=failed`);
  }
}
