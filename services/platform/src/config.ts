import { existsSync, readFileSync } from "node:fs";

/** Loads KEY=value lines from the given files without overriding real environment variables. */
export function loadEnvFiles(paths: string[]): void {
  for (const path of paths) {
    if (!existsSync(path)) continue;
    for (const line of readFileSync(path, "utf8").split("\n")) {
      const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
      if (match && match[2] !== "" && process.env[match[1]!] === undefined) process.env[match[1]!] = match[2]!;
    }
  }
}

const list = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

export interface PlatformConfig {
  port: number;
  databaseUrl: string;
  /** The address browsers reach this service at; used by the development sign-in page. */
  publicUrl: string;
  operatorEmails: string[];
  allowedOrigins: string[];
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): PlatformConfig {
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is not set.");
  const port = Number(env.PLATFORM_PORT ?? 8788);
  return {
    port,
    databaseUrl: env.DATABASE_URL,
    publicUrl: env.PLATFORM_URL ?? `http://localhost:${port}`,
    operatorEmails: list(env.OPERATOR_EMAILS).map((email) => email.toLowerCase()),
    allowedOrigins: list(env.ALLOWED_ORIGINS),
  };
}
