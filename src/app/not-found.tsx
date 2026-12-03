import type { Metadata } from "next";
import Link from "next/link";
import Header from "@/components/Header";
import Footer from "@/components/Footer";

// Shown for any URL that doesn't match a page (and for notFound() calls).
export const metadata: Metadata = {
  title: "Page not found — Giggre",
  robots: { index: false, follow: true },
};

export default function NotFound() {
  return (
    <>
      <Header />
      <main className="flex flex-1 items-center px-6 py-24">
        <div className="mx-auto flex max-w-xl flex-col items-center text-center">
          <p
            className="font-[var(--font-display)] text-7xl font-semibold tracking-tight sm:text-8xl"
            style={{ color: "var(--worker-start)" }}
            aria-hidden
          >
            404
          </p>
          <h1 className="mt-4 font-[var(--font-display)] text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
            We couldn&apos;t find that page
          </h1>
          <p className="mt-3 text-base leading-relaxed text-muted">
            The link may be old, or the page has moved.
          </p>
          <Link
            href="/"
            className="mt-8 rounded-full px-6 py-3 text-sm font-medium text-white shadow-sm transition-opacity hover:opacity-90"
            style={{ background: "linear-gradient(135deg, var(--worker-start), var(--worker-end))" }}
          >
            Back to home
          </Link>
          <p className="mt-5 text-sm text-muted">
            Still stuck?{" "}
            <Link href="/contact" className="font-medium text-ink underline underline-offset-4">
              Contact us
            </Link>
          </p>
        </div>
      </main>
      <Footer />
    </>
  );
}
