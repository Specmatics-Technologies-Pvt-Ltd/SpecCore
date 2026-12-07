"use server";

import { redirect } from "next/navigation";
import { api, PlatformError } from "@/lib/api";

/** Sends a test email to the signed-in operator. */
export async function sendTest() {
  let notice: string;
  try {
    const result = await api<{ to: string }>("/v1/admin/emails/test", { method: "POST" });
    notice = `test=${encodeURIComponent(result.to)}`;
  } catch (err) {
    if (!(err instanceof PlatformError)) throw err;
    notice = `error=${encodeURIComponent(err.message)}`;
  }
  redirect(`/settings?${notice}`);
}
