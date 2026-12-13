"use client";
import { ChevronLeft, Settings2, UserRound } from "lucide-react";
import { modes, type DisplayMode } from "./modes";
import { beginTransition } from "./PresentationBoundary";

export function DisplaySettings({ mode, ro, onBack }: { mode: DisplayMode; ro: boolean; onBack: () => void }) {
  const labels = ro
    ? ["Partener", "Cumpărător cu amănuntul", "Preț client −10%", "Preț client −15%", "Preț client −20%"]
    : ["Партнёр", "Розничный покупатель", "Цена клиенту −10%", "Цена клиенту −15%", "Цена клиенту −20%"];
  return (
    <div className="p-2">
      <button
        type="button"
        className="flex min-h-11 w-full items-center gap-2 px-2 text-sm font-semibold hover:bg-zinc-50"
        onClick={onBack}
      >
        <ChevronLeft size={18} />
        {ro ? "Profil" : "Профиль"}
      </button>
      <a
        className="flex min-h-11 items-center gap-2 border-y border-zinc-200 px-2 text-sm text-zinc-700"
        href="/cabinet/profile"
      >
        <UserRound size={16} />
        {ro ? "Date personale și securitate" : "Личные данные и безопасность"}
      </a>
      <form action="/showroom/settings" method="post" onSubmit={beginTransition}>
        <fieldset className="mt-3">
          <legend className="flex items-center gap-2 px-2 pb-2 text-sm font-semibold">
            <Settings2 size={16} />
            {ro ? "Setări de afișare" : "Настройки отображения"}
          </legend>
          {modes.map((value, i) => (
            <label
              key={value}
              className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 text-sm has-checked:bg-emerald-50 has-checked:font-semibold has-checked:text-emerald-900 hover:bg-zinc-50"
            >
              <input
                type="radio"
                className="size-4 accent-emerald-700"
                name="mode"
                defaultChecked={mode === value}
                value={value}
              />
              {labels[i]}
            </label>
          ))}
        </fieldset>
        <button
          type="submit"
          className="mt-3 min-h-11 w-full rounded-lg bg-emerald-700 text-sm font-semibold text-white hover:bg-emerald-800"
        >
          {ro ? "Aplică" : "Применить"}
        </button>
      </form>
    </div>
  );
}
