import { randomBytes } from "node:crypto";
import { hashSecret, type Account } from "./accounts";
import type { Db } from "./db";

const SESSION_DAYS = 30;

/** Starts a session and returns its token. Only a hash of the token is stored. */
export async function createSession(
  db: Db,
  accountId: string,
  idpSession?: string,
): Promise<{ token: string; expiresAt: Date }> {
  const token = `sess_${randomBytes(32).toString("base64url")}`;
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await db.query("insert into sessions (token_hash, account_id, expires_at, idp_session) values ($1, $2, $3, $4)", [
    hashSecret(token),
    accountId,
    expiresAt,
    idpSession ?? null,
  ]);
  return { token, expiresAt };
}

export async function verifySession(db: Db, token: string): Promise<Account | null> {
  const res = await db.query(
    `select a.id, a.email, a.name, a.role from sessions s join accounts a on a.id = s.account_id
      where s.token_hash = $1 and s.expires_at > now()`,
    [hashSecret(token)],
  );
  return (res.rows[0] as Account | undefined) ?? null;
}

/** Ends the session and returns the identity provider's session id, if one was recorded at sign-in. */
export async function endSession(db: Db, token: string): Promise<string | null> {
  const res = await db.query("delete from sessions where token_hash = $1 returning idp_session", [hashSecret(token)]);
  return (res.rows[0]?.idp_session as string | null | undefined) ?? null;
}
