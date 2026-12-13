"use client";
import { Monitor, Moon, Sun } from "lucide-react";
import { useState } from "react";
import type { Appearance } from "./appearance";

export function AppearanceSwitch({ appearance, ro }: { appearance: Appearance; ro: boolean }) {
  const [active, setActive] = useState(() => {
    const saved = document.querySelector<HTMLElement>("[data-partner-portal]")?.dataset.appearance;
    return saved === "LIGHT" || saved === "DARK" || saved === "SYSTEM" ? saved : appearance.choice;
  });
  const items = [
    ["LIGHT", Sun, ro ? "Zi" : "День"],
    ["DARK", Moon, ro ? "Noapte" : "Ночь"],
    ["SYSTEM", Monitor, ro ? "Sistem" : "Система"],
  ] as const;
  return (
    <div
      className="mx-1 my-2 grid grid-cols-3 gap-1 rounded-xl bg-zinc-100 p-1"
      role="group"
      aria-label={ro ? "Temă" : "Оформление"}
    >
      {items.map(([choice, Icon, label]) => (
        <button
          key={choice}
          data-choice={choice}
          aria-pressed={choice === active}
          type="button"
          className="flex min-h-12 flex-col items-center justify-center gap-1 rounded-lg text-xs font-medium text-zinc-700 aria-pressed:bg-white aria-pressed:text-emerald-800 aria-pressed:shadow-sm"
          onClick={(event) => {
            const shell = event.currentTarget.closest<HTMLElement>("[data-partner-portal]");
            if (!shell) return;
            shell.dataset.appearance = choice;
            document.cookie =
              appearance.key +
              "=" +
              choice +
              "; Path=/; Max-Age=31536000; SameSite=Lax" +
              (location.protocol === "https:" ? "; Secure" : "");
            setActive(choice);
          }}
        >
          <Icon size={16} aria-hidden />
          {label}
        </button>
      ))}
    </div>
  );
}
