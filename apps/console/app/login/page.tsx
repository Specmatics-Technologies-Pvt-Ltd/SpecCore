import type { Metadata } from "next";
import { SignInForm } from "@/components/SignInForm";
import { Logo } from "@/components/ui";
import { signInMethods } from "@/lib/signin";

export const metadata: Metadata = { title: "Sign in" };

const reasons: Record<string, string> = {
  not_operator: "That account is not an operator. Ask whoever runs this platform to add your email to OPERATOR_EMAILS, then sign in again.",
  state: "That sign-in attempt could not be verified. Please try again.",
  failed: "Sign-in did not complete. Please try again.",
  unreachable: "The platform service is not answering. Check that it is running.",
};

export default async function Login({ searchParams }: { searchParams: Promise<{ reason?: string }> }) {
  const { reason } = await searchParams;
  const methods = await signInMethods();
  return (
    <main className="hero-grid flex min-h-screen items-center justify-center px-5">
      <div className="w-full max-w-sm rounded-2xl bg-white p-8 shadow-xl">
        <Logo />
        <h1 className="mt-8 text-xl font-semibold">Operator console</h1>
        <p className="mt-2 text-sm">Products, customers, usage and payments for everything running on this platform.</p>
        {reason && reasons[reason] && (
          <p role="alert" className="mt-5 rounded-lg border border-warn/30 bg-warn/5 px-3.5 py-3 text-sm text-warn">
            {reasons[reason]}
          </p>
        )}
        {methods.length ? (
          <SignInForm methods={methods} />
        ) : (
          <>
            <a href="/auth/login" className="mt-6 block rounded-lg bg-accent px-4 py-2.5 text-center text-sm font-semibold text-white transition-colors hover:bg-accent-dark">
              Sign in
            </a>
            <p className="mt-4 text-xs">You will be sent to the identity provider configured for this platform.</p>
          </>
        )}
      </div>
    </main>
  );
}
