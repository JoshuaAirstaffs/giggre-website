"use client";

import { useEffect, useRef, useState } from "react";

// Renders its children only once the spot comes within `rootMargin` of the
// screen (then keeps them). Until then it's an empty block of `minHeight`,
// so the page below doesn't jump much. Used for below-the-fold homepage
// sections so their code, data and images load on scroll, not on arrival.
export default function LazySection({
  children,
  minHeight = 1,
  rootMargin = "600px 0px",
}: {
  children: React.ReactNode;
  minHeight?: number;
  rootMargin?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [show, setShow] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Very old browsers: just show it.
    if (typeof IntersectionObserver === "undefined") {
      const t = setTimeout(() => setShow(true), 0);
      return () => clearTimeout(t);
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShow(true);
          io.disconnect();
        }
      },
      { rootMargin }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [rootMargin]);

  if (show) return <>{children}</>;
  return <div ref={ref} style={{ minHeight }} aria-hidden />;
}
