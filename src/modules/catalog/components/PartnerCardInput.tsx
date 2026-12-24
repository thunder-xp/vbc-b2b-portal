"use client";

import { useEffect } from "react";

// One listener set for the whole workspace. Only modality changes invalidate styles.
export function PartnerCardInput() {
  useEffect(() => {
    const root = document.documentElement;
    function setInput(mode: "mouse" | "touch" | "keyboard") {
      if (root.dataset.cardInput === mode) return;
      root.dataset.cardInput = mode;
      if (mode === "mouse") window.removeEventListener("pointermove", pointer);
      else window.addEventListener("pointermove", pointer, { passive: true });
    }
    function pointer(event: PointerEvent) {
      if (event.isPrimary) setInput(event.pointerType === "mouse" ? "mouse" : "touch");
    }
    function keyboard(event: KeyboardEvent) {
      if (event.key === "Tab") setInput("keyboard");
    }
    window.addEventListener("pointerover", pointer, true);
    window.addEventListener("pointerdown", pointer, true);
    window.addEventListener("keydown", keyboard, true);
    return () => {
      window.removeEventListener("pointerover", pointer, true);
      window.removeEventListener("pointerdown", pointer, true);
      window.removeEventListener("pointermove", pointer);
      window.removeEventListener("keydown", keyboard, true);
      delete root.dataset.cardInput;
    };
  }, []);
  return null;
}
