import { fileURLToPath } from "node:url";
import { loadEnvFiles } from "./config";

/**
 * Reads local settings files, from the working directory first and then the repository root.
 * Real environment variables always win, so production needs none of these files.
 */
export function loadLocalEnv(): void {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const names = [".env", ".platform.env", ".workos.env"];
  loadEnvFiles([...names, ...names.map((name) => `${root}${name}`)]);
}
