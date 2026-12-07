import { ApiError } from "../errors";
import type { AuthorizeInput, ExchangeInput, Identity, IdentityProvider } from "./types";

export interface WorkosConfig {
  apiKey: string;
  /** The default application's client id. */
  clientId: string;
  /** Client ids of per-product applications, keyed by product id. */
  productClientIds?: Record<string, string>;
}

/** Sign-in through WorkOS AuthKit (GitHub, Google, emailed code, and whatever else is switched on there). */
export class WorkosIdentity implements IdentityProvider {
  readonly name = "workos";

  constructor(private readonly config: WorkosConfig) {}

  private clientId(product?: string): string {
    return (product && this.config.productClientIds?.[product]) || this.config.clientId;
  }

  async authorizeUrl(input: AuthorizeInput): Promise<string> {
    const params = new URLSearchParams({
      response_type: "code",
      client_id: this.clientId(input.product),
      redirect_uri: input.redirectUri,
      state: input.state,
      provider: "authkit",
    });
    return `https://api.workos.com/user_management/authorize?${params}`;
  }

  async exchange(input: ExchangeInput): Promise<Identity> {
    let res: Response;
    try {
      res = await fetch("https://api.workos.com/user_management/authenticate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          grant_type: "authorization_code",
          client_id: this.clientId(input.product),
          client_secret: this.config.apiKey,
          code: input.code,
        }),
      });
    } catch {
      throw new ApiError(502, "identity_unavailable", "Could not reach the sign-in provider. Try again in a moment.");
    }
    if (!res.ok) throw new ApiError(401, "sign_in_failed", "This sign-in link is invalid or has expired. Sign in again.");
    const { user, access_token } = (await res.json()) as { user?: Record<string, any>; access_token?: string };
    if (!user?.id || !user.email) throw new ApiError(502, "identity_error", "The sign-in provider returned no user.");
    return {
      subject: user.id,
      email: user.email,
      emailVerified: user.email_verified === true,
      name: [user.first_name, user.last_name].filter(Boolean).join(" ") || undefined,
      sessionRef: sessionId(access_token),
    };
  }

  logoutUrl(sessionRef: string, returnTo: string): string {
    const params = new URLSearchParams({ session_id: sessionRef, return_to: returnTo });
    return `https://api.workos.com/user_management/sessions/logout?${params}`;
  }
}

/** Reads the WorkOS session id (the `sid` claim) from an access token that WorkOS has just issued to us. */
function sessionId(accessToken: string | undefined): string | undefined {
  try {
    const claims = JSON.parse(Buffer.from(String(accessToken).split(".")[1] ?? "", "base64url").toString("utf8"));
    return typeof claims.sid === "string" ? claims.sid : undefined;
  } catch {
    return undefined;
  }
}
