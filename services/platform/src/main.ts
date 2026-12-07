import { billingFromEnv, coreMigrations, createDb, identityFromEnv, mailerFromEnv, migrate } from "@speccore/core";
import { loadConfig } from "./config";
import { loadLocalEnv } from "./env";
import { buildPlatform } from "./server";

// Settings come from the environment; local files are a convenience for development.
loadLocalEnv();

const config = loadConfig();
const db = createDb(config.databaseUrl);
await migrate(db, [coreMigrations]);

const identity = identityFromEnv(process.env, config.publicUrl);
const billing = billingFromEnv(process.env);
const mailer = mailerFromEnv(process.env, (line) => console.log(line));

const app = await buildPlatform(
  { db, identity, billing, mailer, operatorEmails: config.operatorEmails, allowedOrigins: config.allowedOrigins },
  { logger: true },
);
await app.listen({ port: config.port, host: "0.0.0.0" });

if (identity.name === "dev") app.log.warn("IDENTITY_PROVIDER=dev: anyone can sign in as any email. For local use only.");
if (!billing) app.log.warn("BILLING_PROVIDER is not set: paid plans cannot be bought.");
if (!mailer) app.log.warn("EMAIL_PROVIDER is not set: customers get no payment emails.");
if (!config.operatorEmails.length) app.log.warn("OPERATOR_EMAILS is empty: nobody can open the console.");
