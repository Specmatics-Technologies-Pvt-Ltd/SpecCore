/**
 * The sign-in contract. The platform only ever talks to this interface; each identity
 * provider (WorkOS, any OpenID Connect server, ...) is one adapter that implements it.
 */
export interface Identity {
  /** The provider's stable id for the person. */
  subject: string;
  email: string;
  emailVerified: boolean;
  name?: string;
  /** The provider's id for this sign-in, when it keeps a session of its own that sign-out must end. */
  sessionRef?: string;
}

export interface AuthorizeInput {
  /** Where the provider sends the person back, with ?code=...&state=... */
  redirectUri: string;
  /** An unguessable value the caller checks on return, to stop forged sign-ins. */
  state: string;
  /** The product the person is signing in to, when a provider has one application per product. */
  product?: string;
}

export interface ExchangeInput {
  code: string;
  redirectUri: string;
  product?: string;
}

export interface IdentityProvider {
  readonly name: string;
  /** The provider-hosted sign-in page to send the person to. */
  authorizeUrl(input: AuthorizeInput): Promise<string>;
  /** Swaps the one-time code from the redirect for who the person is. */
  exchange(input: ExchangeInput): Promise<Identity>;
  /**
   * Where to send the browser to end the provider's own session, so the next sign-in asks who the
   * person is again. Providers that keep no session leave this out.
   */
  logoutUrl?(sessionRef: string, returnTo: string): string;
}
