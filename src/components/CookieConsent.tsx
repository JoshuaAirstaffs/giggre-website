"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { readConsent, saveConsent, startAnalytics } from "@/lib/analytics";

// Small bottom banner asking before Google Analytics runs. The choice is
// remembered in this browser; "Cookie settings" in the footer asks again.
export const OPEN_COOKIE_SETTINGS = "giggre:open-cookie-settings";

export default function CookieConsent() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const consent = readConsent();
    if (consent === "accepted") startAnalytics();
    // Deferred so the banner doesn't render during hydration.
    const t = setTimeout(() => setOpen(consent === null), 0);
    const reopen = () => setOpen(true);
    window.addEventListener(OPEN_COOKIE_SETTINGS, reopen);
    return () => {
      clearTimeout(t);
      window.removeEventListener(OPEN_COOKIE_SETTINGS, reopen);
    };
  }, []);

  if (!open) return null;

  function choose(value: "accepted" | "declined") {
    const before = readConsent();
    saveConsent(value);
    setOpen(false);
    if (value === "accepted") startAnalytics();
    // Turning analytics off after it already ran needs a fresh page.
    else if (before === "accepted") window.location.reload();
  }

  return (
    <div
      role="dialog"
      aria-live="polite"
      aria-label="Cookie choices"
      className="fixed inset-x-4 bottom-4 z-50 mx-auto max-w-xl rounded-2xl border border-hairline bg-paper p-4 shadow-lg sm:p-5"
    >
      <p className="text-sm text-ink">
        We use cookies to see how people use Giggre so we can improve it. Sign-in cookies are always on.{" "}
        <Link href="/privacy-policy" className="font-medium underline underline-offset-4">
          Privacy policy
        </Link>
      </p>
      <div className="mt-3 flex justify-end gap-2">
        <button
          type="button"
          onClick={() => choose("declined")}
          className="rounded-full border border-hairline px-4 py-2 text-sm font-medium text-ink transition-colors hover:bg-mist"
        >
          Decline
        </button>
        <button
          type="button"
          onClick={() => choose("accepted")}
          className="rounded-full bg-ink px-4 py-2 text-sm font-medium text-paper transition-opacity hover:opacity-90"
        >
          Accept
        </button>
      </div>
    </div>
  );
}

/** Footer link that brings the banner back. */
export function CookieSettingsButton({ className }: { className?: string }) {
  return (
    <button
      type="button"
      className={className}
      onClick={() => window.dispatchEvent(new Event(OPEN_COOKIE_SETTINGS))}
    >
      Cookie settings
    </button>
  );
}
