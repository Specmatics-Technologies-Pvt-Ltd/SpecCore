import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 px-5 text-center">
      <h1 className="text-2xl font-semibold">Nothing here</h1>
      <p className="text-sm">That page, product or customer does not exist.</p>
      <Link href="/" className="text-sm text-accent hover:text-accent-dark">Back to the overview</Link>
    </main>
  );
}
