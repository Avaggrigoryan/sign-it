"use client";

import { useSyncExternalStore } from "react";

/** Live result of a CSS media query (false during server rendering). */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    onChange => {
      const mql = window.matchMedia(query);
      mql.addEventListener("change", onChange);
      return () => mql.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** Phone-sized layout: matches Tailwind's `md` breakpoint (below 768px). */
export const PHONE_QUERY = "(max-width: 767px)";
