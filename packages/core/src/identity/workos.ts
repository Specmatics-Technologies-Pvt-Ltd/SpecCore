import { ApiError } from "../errors";
import type { AuthorizeInput, ExchangeInput, Identity, IdentityProvider, SignInMethod } from "./types";

export interface WorkosConfig {
  apiKey: string;
  /** The default application's client id. */
  clientId: string;
  /** Client ids of per-product applications, keyed by product id. */
  productClientIds?: Record<string, string>;
  /** The ways products may offer on their own sign-in page. Each must be switched on in WorkOS. */
  methods?: SignInMethod[];
}

const API = "https://api.workos.com/user_management";
const DIRECT = { google: "GoogleOAuth", github: "GitHubOAuth" } as const;
const unreachable = () => new ApiError(502, "identity_unavailable", "Could not reach the sign-in provider. Try again in a moment.");

/** Sign-in through WorkOS AuthKit (GitHub, Google, emailed code, and whatever else is switched on there). */
export class WorkosIdentity implements IdentityProvider {
  readonly name = "workos";

  readonly methods: SignInMethod[];

  constructor(private readonly config: WorkosConfig) {
    this.methods = config.methods ?? [];
  }

  private clientId(product?: string): string {
    return (product && this.config.productClientIds?.[product]) || this.config.clientId;
  }

  async authorizeUrl(input: AuthorizeInput): Promise<string> {
    const params = new URLSearchParams({
      response_type: "code",
      client_id: this.clientId(input.product),
      redirect_uri: input.redirectUri,
      state: input.state,
      provider: input.method ? DIRECT[input.method] : "authkit",
    });
    return `${API}/authorize?${params}`;
  }

  async exchange(input: ExchangeInput): Promise<Identity> {
    const res = await this.authenticate(input.product, { grant_type: "authorization_code", code: input.code });
    if (!res.ok) throw new ApiError(401, "sign_in_failed", "This sign-in link is invalid or has expired. Sign in again.");
    return identityFrom(res.body);
  }

  async sendCode(input: { email: string; product?: string }): Promise<void> {
    let res: Response;
    try {
      res = await fetch(`${API}/magic_auth`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${this.config.apiKey}` },
        body: JSON.stringify({ email: input.email }),
      });
    } catch {
      throw unreachable();
    }
    if (res.status === 429) throw new ApiError(429, "too_many_attempts", "Too many codes were asked for. Wait a few minutes and try again.");
    if (res.status === 400 || res.status === 422) throw new ApiError(400, "invalid_email", "Enter a valid email address.");
    if (!res.ok) throw unreachable();
  }

  async verifyCode(input: { email: string; code: string; product?: string }): Promise<Identity> {
    const res = await this.authenticate(input.product, {
      grant_type: "urn:workos:oauth:grant-type:magic-auth:code",
      email: input.email,
      code: input.code,
    });
    if (!res.ok) throw new ApiError(401, "wrong_code", "That code is wrong or has expired. Check it, or ask for a new one.");
    return identityFrom(res.body);
  }

  async verifyPassword(input: { email: string; password: string; product?: string }): Promise<Identity> {
    const res = await this.authenticate(input.product, { grant_type: "password", email: input.email, password: input.password });
    if (!res.ok) {
      // WorkOS wants the address confirmed first. A code sent to it does that and signs the person in.
      if (res.body.code === "email_verification_required") {
        throw new ApiError(403, "use_code", "Confirm your email first: sign in with a code sent to your email.");
      }
      throw new ApiError(401, "wrong_password", "The email or password is wrong.");
    }
    return identityFrom(res.body);
  }

  private async authenticate(product: string | undefined, grant: Record<string, string>): Promise<{ ok: boolean; body: Record<string, any> }> {
    let res: Response;
    try {
      res = await fetch(`${API}/authenticate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...grant, client_id: this.clientId(product), client_secret: this.config.apiKey }),
      });
    } catch {
      throw unreachable();
    }
    if (res.status === 429) throw new ApiError(429, "too_many_attempts", "Too many attempts. Wait a few minutes and try again.");
    if (res.status >= 500) throw unreachable();
    return { ok: res.ok, body: (await res.json().catch(() => ({}))) as Record<string, any> };
  }

  logoutUrl(sessionRef: string, returnTo: string): string {
    const params = new URLSearchParams({ session_id: sessionRef, return_to: returnTo });
    return `${API}/sessions/logout?${params}`;
  }
}

function identityFrom(body: Record<string, any>): Identity {
  const { user, access_token } = body as { user?: Record<string, any>; access_token?: string };
  if (!user?.id || !user.email) throw new ApiError(502, "identity_error", "The sign-in provider returned no user.");
  return {
    subject: user.id,
    email: user.email,
    emailVerified: user.email_verified === true,
    name: [user.first_name, user.last_name].filter(Boolean).join(" ") || undefined,
    sessionRef: sessionId(access_token),
  };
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
