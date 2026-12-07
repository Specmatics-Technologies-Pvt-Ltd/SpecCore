"use client";

import { useState } from "react";

/** A revoke button that asks once before acting, since a revoked key cannot be restored. */
export function RevokeKey({ action }: { action: () => Promise<void> }) {
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <button type="button" onClick={() => setConfirming(true)} className="text-danger hover:underline">
        Revoke
      </button>
    );
  }
  return (
    <form action={action} className="inline-flex items-center gap-3">
      <span className="text-xs">Stops working at once and cannot be undone.</span>
      <button className="font-semibold text-danger hover:underline">Revoke key</button>
      <button type="button" onClick={() => setConfirming(false)} className="hover:text-ink">
        Keep
      </button>
    </form>
  );
}
