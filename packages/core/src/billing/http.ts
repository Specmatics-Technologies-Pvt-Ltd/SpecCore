import { createHmac, timingSafeEqual } from "node:crypto";
import { ApiError } from "../errors";

export function hmacHex(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(payload).digest("hex");
}

export function sameSignature(expected: string, given: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function invalidSignature(provider: string): ApiError {
  return new ApiError(400, "invalid_signature", `This ${provider} webhook is not signed with the configured secret.`);
}

export function parseJson(rawBody: string): Record<string, any> {
  try {
    return JSON.parse(rawBody);
  } catch {
    throw new ApiError(400, "bad_request", "The webhook body is not valid JSON.");
  }
}

/** Calls a provider's API and returns the parsed JSON, or throws a 502 the customer can understand. */
export async function providerRequest(
  provider: string,
  url: string,
  init: RequestInit,
): Promise<Record<string, any>> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new ApiError(502, "billing_unavailable", `Could not reach ${provider}. Try again in a moment.`);
  }
  const text = await res.text();
  let body: Record<string, any> = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    // Leave the body empty; the status decides below.
  }
  if (!res.ok) {
    const detail = body.error?.description ?? body.error?.message ?? body.error?.detail ?? `HTTP ${res.status}`;
    throw new ApiError(502, "billing_error", `${provider} refused the request: ${detail}`);
  }
  return body;
}
