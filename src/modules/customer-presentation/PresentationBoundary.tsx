"use client";

import { useEffect } from "react";

// Full document navigation discards the previous Next router cache. Invalidate
// suspended documents and other open tabs as well, before displaying their UI.
const channel = "nt-display-transition";
export function announceTransition() {
  try {
    localStorage.setItem(channel, crypto.randomUUID());
  } catch {
    /* storage disabled */
  }
}
export function PresentationBoundary() {
  useEffect(() => {
    const hide = () => {
      document.documentElement.style.visibility = "hidden";
    };
    const disarm = (event: PageTransitionEvent) => {
      if (event.persisted) hide();
    };
    const resume = (event: PageTransitionEvent) => {
      if (event.persisted) location.reload();
    };
    const sync = (event: StorageEvent) => {
      if (event.key === channel) {
        hide();
        // Re-read cookies after the form response commits the new preference.
        location.reload();
      }
    };
    window.addEventListener("pagehide", disarm);
    window.addEventListener("pageshow", resume);
    window.addEventListener("storage", sync);
    try {
      if (sessionStorage.getItem(channel)) {
        sessionStorage.removeItem(channel);
        announceTransition();
      }
    } catch {
      /* storage disabled */
    }
    return () => {
      window.removeEventListener("pagehide", disarm);
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return null;
}

export function beginTransition() {
  try {
    sessionStorage.setItem(channel, "pending");
  } catch {
    /* storage disabled */
  }
}
