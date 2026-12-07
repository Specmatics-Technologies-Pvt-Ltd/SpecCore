import { ApiError } from "../errors";
import type { AuthorizeInput, ExchangeInput, Identity, IdentityProvider } from "./types";

export interface OidcConfig {
  /** The provider's issuer address, e.g. https://auth.example.com or https://example.zitadel.cloud */
  issuer: string;
  clientId: string;
  clientSecret: string;
  scope?: string;
}

interface Discovery {
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint: string;
}

/**
 * Sign-in through any OpenID Connect provider: Zitadel, Keycloak, Auth0, Okta, Entra ID and others.
 * Uses the standard authorization-code flow and reads the person from the userinfo endpoint.
 */
export class OidcIdentity implements IdentityProvider {
  readonly name = "oidc";
  private discovery?: Promise<Discovery>;

  constructor(private readonly config: OidcConfig) {}

  private discover(): Promise<Discovery> {
    this.discovery ??= (async () => {
      const url = `${this.config.issuer.replace(/\/$/, "")}/.well-known/openid-configuration`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`OIDC discovery failed at ${url} (HTTP ${res.status}).`);
      return (await res.json()) as Discovery;
    })();
    // A failed lookup must not be cached, or one outage would break sign-in until restart.
    this.discovery.catch(() => (this.discovery = undefined));
    return this.discovery;
  }

  private async endpoints(): Promise<Discovery> {
    try {
      return await this.discover();
    } catch {
      throw new ApiError(502, "identity_unavailable", "Could not reach the sign-in provider. Try again in a moment.");
    }
  }

  async authorizeUrl(input: AuthorizeInput): Promise<string> {
    const { authorization_endpoint } = await this.endpoints();
    const params = new URLSearchParams({
      response_type: "code",
      client_id: this.config.clientId,
      redirect_uri: input.redirectUri,
      scope: this.config.scope ?? "openid email profile",
      state: input.state,
    });
    return `${authorization_endpoint}${authorization_endpoint.includes("?") ? "&" : "?"}${params}`;
  }

  async exchange(input: ExchangeInput): Promise<Identity> {
    const { token_endpoint, userinfo_endpoint } = await this.endpoints();
    const tokenRes = await fetch(token_endpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: input.code,
        redirect_uri: input.redirectUri,
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
      }),
    }).catch(() => null);
    if (!tokenRes) throw new ApiError(502, "identity_unavailable", "Could not reach the sign-in provider. Try again in a moment.");
    if (!tokenRes.ok) throw new ApiError(401, "sign_in_failed", "This sign-in link is invalid or has expired. Sign in again.");
    const { access_token } = (await tokenRes.json()) as { access_token?: string };

    const userRes = access_token
      ? await fetch(userinfo_endpoint, { headers: { authorization: `Bearer ${access_token}` } }).catch(() => null)
      : null;
    if (!userRes?.ok) throw new ApiError(502, "identity_error", "The sign-in provider did not return the user's details.");
    const user = (await userRes.json()) as Record<string, any>;
    if (!user.sub || !user.email) {
      throw new ApiError(502, "identity_error", "The sign-in provider returned no email. Check that the email scope is granted.");
    }
    return { subject: String(user.sub), email: user.email, emailVerified: user.email_verified === true, name: user.name };
  }
}
