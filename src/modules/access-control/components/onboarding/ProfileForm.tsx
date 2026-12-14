"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useState, useTransition } from "react";

import { createProfileAction } from "../../actions/create-profile.action";
import { updateOwnProfileAction } from "../../actions/update-profile.action";
import type { CurrentProfileDto } from "../../actions/current-profile.action";

import type { PartnerLocale } from "@/src/modules/partner-locale";

type ProfileFormProps = {
  locale?: PartnerLocale;
  profile: CurrentProfileDto | null;
  phoneStatus?: ReactNode;
};

export function ProfileForm({ profile, phoneStatus, locale = "ru" }: ProfileFormProps) {
  const ro = locale === "ro";
  const router = useRouter();
  const isNewProfile = !profile;
  const [fullName, setFullName] = useState(profile?.fullName ?? "");
  const [phone, setPhone] = useState(profile?.phone ?? "");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    setError(null);

    startTransition(async () => {
      const payload = { fullName, phone };
      const result = isNewProfile
        ? await createProfileAction(payload)
        : await updateOwnProfileAction(payload);

      if (result.success) {
        if (isNewProfile) {
          router.replace("/onboarding/access-request");
          return;
        }

        setFullName(result.data.fullName ?? "");
        setPhone(result.data.phone ?? "");
        setMessage(result.message);
        router.refresh();
        return;
      }

      setError(result.message);
    });
  }

  return (
    <form
      className="rounded-lg border border-zinc-200 bg-white p-6 shadow-sm"
      onSubmit={handleSubmit}
    >
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-950">
          {ro ? "Profil" : "Профиль"}
        </h1>
        <p className="mt-2 text-sm text-zinc-600">
          {ro ? "Date de contact" : "Контактные данные"}
        </p>
      </div>

      <div className="mt-6 grid gap-5">
        <label className="grid gap-2 text-sm font-medium text-zinc-800">
          {ro ? "Nume și prenume" : "Имя и фамилия"}
          <input
            className="h-10 rounded-md border border-zinc-300 px-3 text-sm outline-none focus:border-zinc-950"
            name="fullName"
            onChange={(event) => setFullName(event.target.value)}
            value={fullName}
          />
        </label>

        <label className="grid gap-2 text-sm font-medium text-zinc-800">
          {ro ? "Telefon" : "Телефон"}
          <input
            className="h-10 rounded-md border border-zinc-300 px-3 text-sm outline-none focus:border-zinc-950"
            name="phone"
            onChange={(event) => setPhone(event.target.value)}
            value={phone}
          />
        </label>
        {!isNewProfile ? phoneStatus : null}
      </div>

      {message && (
        <p className="mt-4 rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {message}
        </p>
      )}
      {error && (
        <p className="mt-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      )}

      <button
        className="mt-6 inline-flex h-10 items-center justify-center rounded-md bg-zinc-950 px-4 text-sm font-medium text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:bg-zinc-400"
        disabled={isPending}
        type="submit"
      >
        {isPending
          ? (ro ? "Se salvează…" : "Сохранение…")
          : isNewProfile
            ? (ro ? "Creează profilul" : "Создать профиль")
            : (ro ? "Salvează" : "Сохранить")}
      </button>
    </form>
  );
}
