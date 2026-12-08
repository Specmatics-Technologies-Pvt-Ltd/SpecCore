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

/** A way to sign in that a product can offer on its own page, without the provider's hosted page. */
export type SignInMethod = "google" | "github" | "code" | "password";

export interface AuthorizeInput {
  /** Go straight to this sign-in service instead of the provider's hosted page. */
  method?: "google" | "github";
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
  /**
   * The ways a product may offer on its own sign-in page. Left out or empty, the person is always
   * sent to the provider's hosted page.
   */
  readonly methods?: SignInMethod[];
  /** Emails the person a one-time code. Says nothing about whether the address has an account. */
  sendCode?(input: { email: string; product?: string }): Promise<void>;
  /** Checks an emailed code and returns who the person is. */
  verifyCode?(input: { email: string; code: string; product?: string }): Promise<Identity>;
  /** Checks an email and password and returns who the person is. */
  verifyPassword?(input: { email: string; password: string; product?: string }): Promise<Identity>;
}
