import Link from "next/link";
import { redirect } from "next/navigation";
import { Nav } from "@/components/Nav";
import { Logo } from "@/components/ui";
import { api } from "@/lib/api";
import type { Account } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const { account } = await api<{ account: Account }>("/v1/me");
  if (account.role !== "operator") redirect("/login?reason=not_operator");
  return (
    <div className="min-h-screen md:flex">
      <aside className="hero-grid flex shrink-0 flex-col gap-6 px-4 py-5 md:sticky md:top-0 md:h-screen md:w-60">
        <Link href="/" className="px-2">
          <Logo dark />
        </Link>
        <Nav />
        <div className="mt-auto hidden border-t border-white/10 px-2 pt-4 md:block">
          <p className="truncate text-sm text-white" title={account.email}>{account.name ?? account.email}</p>
          <p className="text-xs text-white/55">Operator</p>
          <form action="/auth/logout" method="post" className="mt-3">
            <button className="text-sm text-white/70 underline-offset-4 hover:text-white hover:underline">Sign out</button>
          </form>
        </div>
      </aside>
      <main id="main" className="min-w-0 flex-1 px-5 py-8 md:px-10">
        <div className="mx-auto max-w-6xl">{children}</div>
      </main>
    </div>
  );
}
