import { createAccount, type Account } from "../accounts";
import type { Db } from "../db";
import { ApiError } from "../errors";
import { DevIdentity } from "./dev";
import { OidcIdentity } from "./oidc";
import type { Identity, IdentityProvider, SignInMethod } from "./types";
import { WorkosIdentity } from "./workos";

export * from "./types";
export { WorkosIdentity, type WorkosConfig } from "./workos";
export { OidcIdentity, type OidcConfig } from "./oidc";
export { DevIdentity } from "./dev";

type Env = Record<string, string | undefined>;

function need(env: Env, provider: string, names: string[]): string[] {
  const missing = names.filter((name) => !env[name]);
  if (missing.length) throw new Error(`IDENTITY_PROVIDER=${provider} needs ${missing.join(", ")} to be set.`);
  return names.map((name) => env[name]!);
}

/** Builds the sign-in adapter named by IDENTITY_PROVIDER. */
export function identityFromEnv(env: Env, platformUrl: string): IdentityProvider {
  const provider = (env.IDENTITY_PROVIDER ?? "dev").toLowerCase();
  switch (provider) {
    case "dev":
      if (env.NODE_ENV === "production") {
        throw new Error("IDENTITY_PROVIDER=dev signs anyone in as any email. Set workos or oidc in production.");
      }
      return new DevIdentity(platformUrl);
    case "workos": {
      const [apiKey, clientId] = need(env, provider, ["WORKOS_API_KEY", "WORKOS_CLIENT_ID"]);
      // WORKOS_PRODUCT_CLIENT_IDS=easydocparse=client_abc,otherproduct=client_def
      const productClientIds = Object.fromEntries(
        (env.WORKOS_PRODUCT_CLIENT_IDS ?? "")
          .split(",")
          .map((pair) => pair.trim().split("=", 2))
          .filter((pair): pair is [string, string] => Boolean(pair[0] && pair[1])),
      );
      // WORKOS_SIGN_IN_METHODS=google,github,code,password lets products show their own sign-in page.
      const known = ["google", "github", "code", "password"] as const;
      const methods = (env.WORKOS_SIGN_IN_METHODS ?? "")
        .split(",")
        .map((name) => name.trim().toLowerCase())
        .filter((name): name is SignInMethod => (known as readonly string[]).includes(name));
      return new WorkosIdentity({ apiKey: apiKey!, clientId: clientId!, productClientIds, methods });
    }
    case "oidc": {
      const [issuer, clientId, clientSecret] = need(env, provider, ["OIDC_ISSUER", "OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET"]);
      return new OidcIdentity({ issuer: issuer!, clientId: clientId!, clientSecret: clientSecret!, scope: env.OIDC_SCOPE });
    }
    default:
      throw new Error(`IDENTITY_PROVIDER must be workos, oidc or dev (got "${provider}").`);
  }
}

/**
 * Finds or creates the account for a signed-in person.
 * A returning person is matched by the provider's id. A first sign-in is linked to an existing
 * account with the same email only when the provider has verified that email.
 */
export async function accountForIdentity(
  db: Db,
  providerName: string,
  identity: Identity,
  operatorEmails: string[] = [],
): Promise<Account> {
  const subject = `${providerName}:${identity.subject}`;
  const email = identity.email.toLowerCase();
  const role = operatorEmails.includes(email) && identity.emailVerified ? "operator" : null;

  const known = await db.query(
    `update accounts set name = coalesce($2, name), role = coalesce($3, role)
      where idp_subject = $1 returning id, email, name, role`,
    [subject, identity.name ?? null, role],
  );
  if (known.rows[0]) return known.rows[0] as Account;

  const sameEmail = await db.query("select id, idp_subject from accounts where email = $1", [email]);
  if (sameEmail.rows[0]) {
    if (!identity.emailVerified || sameEmail.rows[0].idp_subject) {
      throw new ApiError(409, "email_in_use", "An account with this email already exists. Sign in the way you did before.");
    }
    const linked = await db.query(
      `update accounts set idp_subject = $1, name = coalesce($2, name), role = coalesce($3, role)
        where id = $4 returning id, email, name, role`,
      [subject, identity.name ?? null, role, sameEmail.rows[0].id],
    );
    return linked.rows[0] as Account;
  }
  return createAccount(db, email, { name: identity.name, idpSubject: subject, role: role ?? "customer" });
}
