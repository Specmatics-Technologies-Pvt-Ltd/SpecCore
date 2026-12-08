import { NextResponse, type NextRequest } from "next/server";
import { readForm, signInStep } from "@/lib/signin";

/** Signs the person in with their email and password. */
export async function POST(request: NextRequest) {
  const form = await readForm(request);
  if (form instanceof NextResponse) return form;
  return signInStep("/v1/auth/password", { email: form.email ?? "", password: form.password ?? "" });
}
