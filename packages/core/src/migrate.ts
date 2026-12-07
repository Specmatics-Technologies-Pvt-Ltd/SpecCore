import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Db } from "./db";

export interface MigrationSource {
  /** Prefix that keeps migration names unique across the core and each product. */
  namespace: string;
  dir: string;
}

export const coreMigrations: MigrationSource = {
  namespace: "core",
  dir: fileURLToPath(new URL("../migrations", import.meta.url)),
};

/** Applies every .sql file not yet recorded, in file-name order, one transaction per file. */
export async function migrate(db: Db, sources: MigrationSource[]): Promise<string[]> {
  await db.query(
    `create table if not exists schema_migrations (
       name text primary key,
       applied_at timestamptz not null default now()
     )`,
  );
  const applied: string[] = [];
  for (const source of sources) {
    const files = readdirSync(source.dir).filter((f) => f.endsWith(".sql")).sort();
    for (const file of files) {
      const name = `${source.namespace}/${file}`;
      const done = await db.query("select 1 from schema_migrations where name = $1", [name]);
      if (done.rowCount) continue;
      const client = await db.connect();
      try {
        await client.query("begin");
        await client.query(readFileSync(join(source.dir, file), "utf8"));
        await client.query("insert into schema_migrations (name) values ($1)", [name]);
        await client.query("commit");
        applied.push(name);
      } catch (err) {
        await client.query("rollback");
        throw err;
      } finally {
        client.release();
      }
    }
  }
  return applied;
}
