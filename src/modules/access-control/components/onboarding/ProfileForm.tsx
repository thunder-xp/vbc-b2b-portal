"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useState, useTransition } from "react";

import { createProfileAction } from "../../actions/create-profile.action";
import { updateOwnProfileAction } from "../../actions/update-profile.action";
import type { CurrentProfileDto } from "../../actions/current-profile.action";

import type { FailedActionResult } from "../../actions/action-result";
import type { PartnerLocale } from "@/src/modules/partner-locale";

type ProfileFormProps = {
  locale?: PartnerLocale;
  profile: CurrentProfileDto | null;
  phoneStatus?: ReactNode;
};

function profileFailureMessage(error: FailedActionResult, locale: PartnerLocale) {
  const ro = locale === "ro";
  switch (error.errorCode) {
    case "AUTH_REQUIRED":
      return ro ? "Autentificați-vă din nou pentru a salva profilul." : "Войдите снова, чтобы сохранить профиль.";
    case "FORBIDDEN":
    case "PERMISSION_REQUIRED":
      return ro ? "Nu aveți permisiunea de a modifica profilul." : "У вас нет прав на изменение профиля.";
    case "INVALID_PHONE":
      return ro ? "Introduceți un număr de telefon valid din Moldova." : "Введите действительный номер телефона Молдовы.";
    case "INVALID_STATE":
    case "INVALID_INPUT":
      return ro ? "Verificați datele profilului și numărul de telefon." : "Проверьте данные профиля и номер телефона.";
    case "PHONE_ALREADY_IN_USE":
      return ro
        ? "Numărul necesită verificare. Contactați echipa de asistență Novotech."
        : "Номер требует сверки. Обратитесь в поддержку Novotech.";
    case "ONBOARDING_STATE_CONFLICT":
    case "TEMPORARY_SERVER_ERROR": {
      // The creation action includes the support reference only in the message.
      const reference = error.message.match(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/i)?.[0];
      const help = ro
        ? "Încercați din nou sau contactați echipa de asistență Novotech."
        : "Повторите попытку или обратитесь в поддержку Novotech.";
      return reference ? help + (ro ? " Cod: " : " Код: ") + reference : help;
    }
    case "ACCESS_CONTROL_ERROR":
      return ro
        ? "Verificați datele profilului sau contactați echipa de asistență Novotech."
        : "Проверьте данные профиля или обратитесь в поддержку Novotech.";
    default:
      return ro ? "Profilul nu a putut fi salvat. Încercați din nou." : "Не удалось сохранить профиль. Попробуйте ещё раз.";
  }
}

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
        setMessage(ro ? "Profilul a fost salvat." : "Профиль сохранён.");
        router.refresh();
        return;
      }

      setError(profileFailureMessage(result, locale));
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
        <p role="status" className="mt-4 rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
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
