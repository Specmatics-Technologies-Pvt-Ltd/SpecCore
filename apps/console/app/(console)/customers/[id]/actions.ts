"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { api, PlatformError } from "@/lib/api";

/** Revokes one of a customer's API keys. The customer is emailed. */
export async function revokeKey(accountId: string, keyId: string) {
  let notice = "key_revoked=1";
  try {
    await api(`/v1/admin/keys/${encodeURIComponent(keyId)}`, { method: "DELETE" });
  } catch (err) {
    if (!(err instanceof PlatformError)) throw err;
    notice = `error=${encodeURIComponent(err.message)}`;
  }
  revalidatePath(`/customers/${accountId}`);
  redirect(`/customers/${accountId}?${notice}`);
}

/** Moves a customer to a plan without a payment. */
export async function setPlan(accountId: string, product: string, formData: FormData) {
  const plan = String(formData.get("plan") ?? "");
  let notice = `plan_set=${encodeURIComponent(`${product}:${plan}`)}`;
  try {
    await api(`/v1/admin/customers/${encodeURIComponent(accountId)}/plan`, {
      method: "POST",
      body: JSON.stringify({ product, plan }),
    });
  } catch (err) {
    if (!(err instanceof PlatformError)) throw err;
    notice = `error=${encodeURIComponent(err.message)}`;
  }
  revalidatePath(`/customers/${accountId}`);
  redirect(`/customers/${accountId}?${notice}`);
}
