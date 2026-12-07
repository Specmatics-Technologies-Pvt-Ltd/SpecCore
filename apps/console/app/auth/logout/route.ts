import { NextResponse, type NextRequest } from "next/server";
import { consoleUrl, platform, SESSION_COOKIE } from "@/lib/api";

export async function POST(request: NextRequest) {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  let next = `${consoleUrl}/login`;
  if (token) {
    // The platform ends our session and, when the sign-in provider keeps one of its own, says where to end that too.
    const result = await platform<{ logout_url?: string }>("/v1/auth/logout", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ return_to: consoleUrl }),
    }).catch(() => undefined);
    if (result?.logout_url) next = result.logout_url;
  }
  const response = NextResponse.redirect(next, 303);
  response.cookies.delete(SESSION_COOKIE);
  return response;
}
