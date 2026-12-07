import { cookies } from "next/headers";
import { redirect } from "next/navigation";

export const SESSION_COOKIE = "console_session";
export const STATE_COOKIE = "console_signin_state";

export const platformUrl = (process.env.PLATFORM_API_URL ?? "http://localhost:8788").replace(/\/$/, "");
export const consoleUrl = (process.env.CONSOLE_URL ?? "http://localhost:3230").replace(/\/$/, "");
export const callbackUrl = `${consoleUrl}/auth/callback`;

export class PlatformError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Calls the platform service without a session. Used during sign-in. */
export async function platform<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${platformUrl}${path}`, { ...init, cache: "no-store" });
  } catch {
    throw new PlatformError(503, "platform_unreachable", `The platform service at ${platformUrl} is not answering.`);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new PlatformError(res.status, body.error?.code ?? "error", body.error?.message ?? `HTTP ${res.status}`);
  return body as T;
}

/**
 * Calls the platform service as the signed-in operator.
 * Sends people who are not signed in to the sign-in page, and non-operators to an explanation.
 */
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) redirect("/login");
  try {
    return await platform<T>(path, {
      ...init,
      headers: { ...init.headers, authorization: `Bearer ${token}`, ...(init.body ? { "content-type": "application/json" } : {}) },
    });
  } catch (err) {
    if (err instanceof PlatformError && err.status === 401) redirect("/login");
    if (err instanceof PlatformError && err.status === 403) redirect("/login?reason=not_operator");
    throw err;
  }
}
