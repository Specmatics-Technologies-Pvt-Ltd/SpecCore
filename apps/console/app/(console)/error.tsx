"use client";

export default function ConsoleError({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <div className="rounded-xl border border-danger/30 bg-white p-8">
      <h1 className="text-xl font-semibold">This page could not load</h1>
      <p className="mt-2 text-sm">{error.message || "The platform service did not answer."}</p>
      <button onClick={reset} className="mt-5 rounded-lg bg-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink-soft">
        Try again
      </button>
    </div>
  );
}
