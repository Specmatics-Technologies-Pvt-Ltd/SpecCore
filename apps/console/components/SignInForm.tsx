"use client";

import { useState, type FormEvent } from "react";
import type { SignInMethod } from "@/lib/signin";

type Step = "email" | "code" | "password";

const inputClass =
  "mt-1.5 w-full rounded-md border border-line bg-white px-3.5 py-2.5 text-sm text-ink placeholder:text-body/50 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20";
const primary =
  "mt-4 w-full rounded-md bg-accent px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-accent-dark disabled:opacity-60";
const outline =
  "flex w-full items-center justify-center gap-2.5 rounded-md border border-line bg-white px-5 py-3 text-sm font-semibold text-ink transition-colors hover:bg-mist";
const link = "font-medium text-accent underline-offset-4 hover:underline";

function GitHubMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  );
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62Z" />
      <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.33-1.58-5.04-3.71H.96v2.33A9 9 0 0 0 9 18Z" />
      <path fill="#FBBC05" d="M3.96 10.71A5.41 5.41 0 0 1 3.68 9c0-.6.1-1.17.28-1.71V4.96H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.04l3-2.33Z" />
      <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.59C13.46.89 11.43 0 9 0A9 9 0 0 0 .96 4.96l3 2.33C4.67 5.16 6.66 3.58 9 3.58Z" />
    </svg>
  );
}

/** The sign-in form on the console's own page: Google, GitHub, a code sent by email, or a password. */
export function SignInForm({ methods }: { methods: SignInMethod[] }) {
  const has = (method: SignInMethod) => methods.includes(method);
  const [step, setStep] = useState<Step>(has("code") ? "email" : "password");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  async function send(path: string, fields: Record<string, string>): Promise<{ ok: boolean; code?: string }> {
    setBusy(true);
    setError("");
    setNote("");
    try {
      const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(fields) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(body.message ?? "Something went wrong. Please try again.");
        return { ok: false, code: body.code };
      }
      return { ok: true };
    } catch {
      setError("We could not reach the server. Check your connection and try again.");
      return { ok: false };
    } finally {
      setBusy(false);
    }
  }

  // A full page load, so the header and every page see the new session.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  const enter = () => window.location.assign("/");

  const value = (event: FormEvent<HTMLFormElement>, name: string) => String(new FormData(event.currentTarget).get(name) ?? "").trim();

  async function askForCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const address = value(event, "email");
    if ((await send("/auth/code", { email: address })).ok) {
      setEmail(address);
      setStep("code");
    }
  }

  async function checkCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if ((await send("/auth/code/verify", { email, code: value(event, "code") })).ok) enter();
  }

  async function resend() {
    if ((await send("/auth/code", { email })).ok) setNote("A new code is on its way. Earlier codes no longer work.");
  }

  async function withPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const address = value(event, "email");
    setEmail(address);
    const result = await send("/auth/password", { email: address, password: String(new FormData(event.currentTarget).get("password") ?? "") });
    if (result.ok) enter();
  }

  const change = (to: Step) => {
    setError("");
    setNote("");
    setStep(to);
  };

  return (
    <div className="mt-6">
      {(has("google") || has("github")) && (
        <div className="space-y-3">
          {has("google") && (
            <a href="/auth/login?method=google" className={outline}>
              <GoogleMark />
              Continue with Google
            </a>
          )}
          {has("github") && (
            <a href="/auth/login?method=github" className={outline}>
              <GitHubMark />
              Continue with GitHub
            </a>
          )}
          {(has("code") || has("password")) && (
            <div className="flex items-center gap-3 py-2 text-xs uppercase tracking-wide text-body">
              <span className="h-px flex-1 bg-line" />
              or
              <span className="h-px flex-1 bg-line" />
            </div>
          )}
        </div>
      )}

      {step === "email" && (
        <form onSubmit={askForCode}>
          <label htmlFor="email" className="text-sm font-medium text-ink">Email</label>
          <input id="email" name="email" type="email" autoComplete="email" required defaultValue={email} placeholder="you@company.com" className={inputClass} />
          <button type="submit" disabled={busy} className={primary}>{busy ? "Sending" : "Email me a sign-in code"}</button>
          {has("password") && (
            <p className="mt-4 text-center text-sm">
              <button type="button" className={link} onClick={() => change("password")}>Use a password instead</button>
            </p>
          )}
        </form>
      )}

      {step === "code" && (
        <form onSubmit={checkCode}>
          <p className="text-sm leading-relaxed">
            We sent a 6-digit code to <span className="font-medium text-ink">{email}</span>. It works for 10 minutes.
          </p>
          <label htmlFor="code" className="mt-4 block text-sm font-medium text-ink">Code</label>
          <input
            id="code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9 ]*"
            maxLength={9}
            required
            autoFocus
            className={`${inputClass} text-center text-lg tracking-[0.4em]`}
          />
          <button type="submit" disabled={busy} className={primary}>{busy ? "Checking" : "Sign in"}</button>
          <p className="mt-4 flex justify-between text-sm">
            <button type="button" className={link} disabled={busy} onClick={resend}>Send a new code</button>
            <button type="button" className={link} onClick={() => change("email")}>Use another email</button>
          </p>
        </form>
      )}

      {step === "password" && (
        <form onSubmit={withPassword}>
          <label htmlFor="email" className="text-sm font-medium text-ink">Email</label>
          <input id="email" name="email" type="email" autoComplete="email" required defaultValue={email} placeholder="you@company.com" className={inputClass} />
          <label htmlFor="password" className="mt-4 block text-sm font-medium text-ink">Password</label>
          <input id="password" name="password" type="password" autoComplete="current-password" required className={inputClass} />
          <button type="submit" disabled={busy} className={primary}>{busy ? "Signing in" : "Sign in"}</button>
          {has("code") && (
            <p className="mt-4 text-center text-sm">
              <button type="button" className={link} onClick={() => change("email")}>No password? Get a code by email</button>
            </p>
          )}
        </form>
      )}

      {error && <p role="alert" className="mt-4 rounded-md border border-danger/30 bg-danger/5 px-4 py-3 text-sm text-danger">{error}</p>}
      {note && <p role="status" className="mt-4 rounded-md border border-signal/30 bg-signal/5 px-4 py-3 text-sm text-signal">{note}</p>}
    </div>
  );
}
