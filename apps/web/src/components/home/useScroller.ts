"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** A sideways scroller: which ways it can still go, and a step either way (in right-to-left languages too). */
export function useScroller<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [can, setCan] = useState({ back: false, forward: false });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const at = Math.abs(el.scrollLeft); // negative in right-to-left
      const next = { back: at > 1, forward: at < el.scrollWidth - el.clientWidth - 1 };
      setCan((c) => (c.back === next.back && c.forward === next.forward ? c : next));
    };
    el.addEventListener("scroll", update, { passive: true });
    // Also reports once at the start, and when the content changes size (songs arriving, another language).
    const sizes = new ResizeObserver(update);
    sizes.observe(el);
    if (el.firstElementChild) sizes.observe(el.firstElementChild);
    return () => {
      el.removeEventListener("scroll", update);
      sizes.disconnect();
    };
  });

  const step = useCallback((way: 1 | -1) => {
    const el = ref.current;
    if (!el) return;
    const flip = getComputedStyle(el).direction === "rtl" ? -1 : 1;
    el.scrollBy({ left: way * flip * el.clientWidth * 0.7, behavior: "smooth" });
  }, []);

  return { ref, ...can, step };
}
