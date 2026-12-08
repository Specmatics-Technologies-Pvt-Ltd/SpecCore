import { NextResponse, type NextRequest } from "next/server";
import { readForm, signInStep } from "@/lib/signin";

/** Emails a one-time sign-in code to the address given. */
export async function POST(request: NextRequest) {
  const form = await readForm(request);
  if (form instanceof NextResponse) return form;
  return signInStep("/v1/auth/code", { email: form.email ?? "" });
}
