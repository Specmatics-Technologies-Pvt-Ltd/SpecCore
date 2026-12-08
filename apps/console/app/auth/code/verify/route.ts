import { NextResponse, type NextRequest } from "next/server";
import { readForm, signInStep } from "@/lib/signin";

/** Checks the emailed code and signs the person in. */
export async function POST(request: NextRequest) {
  const form = await readForm(request);
  if (form instanceof NextResponse) return form;
  return signInStep("/v1/auth/code/verify", { email: form.email ?? "", code: form.code ?? "" });
}
