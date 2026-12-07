import { randomBytes } from "node:crypto";

/** Prefixed random id, e.g. newId("ext") -> "ext_9f2c1ab0c3d4e5f6a7b8". */
export function newId(prefix: string): string {
  return `${prefix}_${randomBytes(10).toString("hex")}`;
}
