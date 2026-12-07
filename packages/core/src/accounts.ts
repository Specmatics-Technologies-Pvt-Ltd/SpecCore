import { createHash, randomBytes } from "node:crypto";
import type { Db } from "./db";
import { ApiError } from "./errors";
import { newId } from "./ids";

export interface Account {
  id: string;
  email: string;
  name: string | null;
  role: "customer" | "operator";
}

/** An account as seen by one product: who it is, and its plan on that product. */
export interface ProductAccount extends Account {
  plan: string;
}

const COLUMNS = "id, email, name, role";

export async function createAccount(
  db: Db,
  email: string,
  extra: { name?: string | null; idpSubject?: string; role?: Account["role"] } = {},
): Promise<Account> {
  const res = await db.query(
    `insert into accounts (id, email, name, idp_subject, role) values ($1, $2, $3, $4, $5) returning ${COLUMNS}`,
    [newId("acc"), email.toLowerCase(), extra.name ?? null, extra.idpSubject ?? null, extra.role ?? "customer"],
  );
  return res.rows[0] as Account;
}

export async function findAccountByEmail(db: Db, email: string): Promise<Account | null> {
  const res = await db.query(`select ${COLUMNS} from accounts where email = $1`, [email.toLowerCase()]);
  return (res.rows[0] as Account | undefined) ?? null;
}

export async function getAccount(db: Db, id: string): Promise<Account | null> {
  const res = await db.query(`select ${COLUMNS} from accounts where id = $1`, [id]);
  return (res.rows[0] as Account | undefined) ?? null;
}

export function hashSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

export interface ApiKeyInfo {
  id: string;
  name: string;
  prefix: string;
  created_at: string;
  last_used_at: string | null;
  expires_at: string | null;
}

/** Active keys one account may hold for one product. */
export const MAX_API_KEYS = 10;

/**
 * Creates an API key for one product, in the form <product prefix>_live_<random>.
 * The full key is returned once and only its hash is stored.
 */
export async function createApiKey(
  db: Db,
  accountId: string,
  product: string,
  name: string,
  options: { expiresInDays?: number; maxKeys?: number } = {},
): Promise<{ id: string; key: string; prefix: string; expiresAt: Date | null }> {
  const max = options.maxKeys ?? MAX_API_KEYS;
  const active = await db.query(
    `select count(*)::int as n from api_keys
      where account_id = $1 and product = $2 and revoked_at is null and (expires_at is null or expires_at > now())`,
    [accountId, product],
  );
  if (active.rows[0].n >= max) {
    throw new ApiError(409, "key_limit_reached", `You already have ${max} active API keys. Revoke one you no longer use, then create a new one.`);
  }
  const registered = await db.query("select key_prefix from products where id = $1", [product]);
  const key = `${registered.rows[0]?.key_prefix ?? "sk"}_live_${randomBytes(24).toString("base64url")}`;
  const id = newId("key");
  const prefix = key.slice(0, key.indexOf("_live_") + 10);
  const expiresAt = options.expiresInDays ? new Date(Date.now() + options.expiresInDays * 24 * 60 * 60 * 1000) : null;
  await db.query(
    "insert into api_keys (id, account_id, product, name, prefix, key_hash, expires_at) values ($1, $2, $3, $4, $5, $6, $7)",
    [id, accountId, product, name, prefix, hashSecret(key), expiresAt],
  );
  return { id, key, prefix, expiresAt };
}

/** Keys that have not been revoked, including expired ones so their owner can see why they stopped working. */
export async function listApiKeys(db: Db, accountId: string, product: string): Promise<ApiKeyInfo[]> {
  const res = await db.query(
    `select id, name, prefix, created_at, last_used_at, expires_at from api_keys
      where account_id = $1 and product = $2 and revoked_at is null order by created_at`,
    [accountId, product],
  );
  return res.rows as ApiKeyInfo[];
}

export async function revokeApiKey(db: Db, accountId: string, keyId: string): Promise<boolean> {
  const res = await db.query(
    "update api_keys set revoked_at = now() where id = $1 and account_id = $2 and revoked_at is null",
    [keyId, accountId],
  );
  return (res.rowCount ?? 0) > 0;
}

/** Revokes any key, whoever owns it. For operators, when a customer reports a leak. */
export async function revokeApiKeyAsOperator(
  db: Db,
  keyId: string,
): Promise<{ account: Account; product: string; name: string; prefix: string } | null> {
  const res = await db.query(
    `update api_keys k set revoked_at = now() from accounts a
      where k.id = $1 and k.revoked_at is null and a.id = k.account_id
      returning a.id, a.email, a.name as account_name, a.role, k.product, k.name, k.prefix`,
    [keyId],
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    account: { id: row.id, email: row.email, name: row.account_name, role: row.role },
    product: row.product,
    name: row.name,
    prefix: row.prefix,
  };
}

/**
 * Returns the owning account and its plan for a live key of this product,
 * or null if the key is unknown, revoked, expired or belongs to another product.
 */
export async function verifyApiKey(db: Db, key: string, product: string): Promise<ProductAccount | null> {
  const res = await db.query(
    `update api_keys k set last_used_at = now()
       from accounts a
       left join subscriptions s on s.account_id = a.id and s.product = $2
      where k.key_hash = $1 and k.product = $2 and k.revoked_at is null
        and (k.expires_at is null or k.expires_at > now()) and a.id = k.account_id
      returning a.id, a.email, a.name, a.role, coalesce(s.plan, 'free') as plan`,
    [hashSecret(key), product],
  );
  return (res.rows[0] as ProductAccount | undefined) ?? null;
}
