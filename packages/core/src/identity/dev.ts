import { randomBytes } from "node:crypto";
import { hmacHex, sameSignature } from "../billing/http";
import { ApiError } from "../errors";
import type { AuthorizeInput, ExchangeInput, Identity, IdentityProvider } from "./types";

/**
 * Sign-in for local development only: the person types any email and is signed in as it.
 * There is no proof of who they are, so the platform refuses to start with it in production.
 */
export class DevIdentity implements IdentityProvider {
  readonly name = "dev";
  private readonly secret = randomBytes(32).toString("hex");

  /** @param platformUrl the public address of the platform service, which serves the email form. */
  constructor(private readonly platformUrl: string) {}

  async authorizeUrl(input: AuthorizeInput): Promise<string> {
    const params = new URLSearchParams({ redirect_uri: input.redirectUri, state: input.state });
    return `${this.platformUrl.replace(/\/$/, "")}/v1/auth/dev?${params}`;
  }

  /** The one-time code handed back to the redirect address: the email plus a signature only this process can make. */
  codeFor(email: string): string {
    const payload = Buffer.from(email.trim().toLowerCase()).toString("base64url");
    return `${payload}.${hmacHex(this.secret, payload)}`;
  }

  async exchange(input: ExchangeInput): Promise<Identity> {
    const [payload = "", signature = ""] = input.code.split(".");
    if (!payload || !sameSignature(hmacHex(this.secret, payload), signature)) {
      throw new ApiError(401, "sign_in_failed", "This sign-in link is invalid or has expired. Sign in again.");
    }
    const email = Buffer.from(payload, "base64url").toString();
    return { subject: email, email, emailVerified: true };
  }
}
