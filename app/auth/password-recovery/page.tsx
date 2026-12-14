import Link from "next/link";
import { isPublicLocale } from "@/src/modules/public-locale/public-locale";
import { PasswordRecoveryForm } from "@/src/modules/auth/components/PasswordRecoveryForm";

export default async function PasswordRecoveryPage({
  searchParams,
}: {
  searchParams: Promise<{ recovery_error?: string; lang?: string }>;
}) {
  const { recovery_error: error, lang } = await searchParams;
  const locale = lang && isPublicLocale(lang) ? lang : undefined;
  const ro = locale === "ro";

  return (
    <main className="mx-auto flex min-h-[70vh] w-full max-w-md items-center px-4 py-10" lang={ro ? "ro" : "ru"}>
      <section className="w-full min-w-0 rounded-lg border border-zinc-200 bg-white p-6">
        <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">{ro ? "Securitate" : "Безопасность"}</p>
        <h1 className="mt-2 text-2xl font-semibold">{ro ? "Parolă nouă" : "Новый пароль"}</h1>
        <p className="mt-2 text-sm text-zinc-600">
          {ro
            ? "Setați o parolă nouă pentru cont. Administratorul nu vede și nu stabilește parola."
            : "Установите новый пароль для своей учётной записи. Администратор не видит и не задаёт пароль."}
        </p>
        {error ? (
          <p className="mt-4 text-sm text-red-700" role="alert">
            {ro
              ? "Linkul este nevalid sau a expirat. Solicitați administratorului un link nou."
              : "Ссылка недействительна или истекла. Запросите новую ссылку у администратора."}
          </p>
        ) : <PasswordRecoveryForm locale={locale} />}
        <Link className="mt-5 flex min-h-11 items-center justify-center border border-zinc-300 px-4 text-sm font-semibold" href={locale ? `/auth/sign-in?lang=${locale}` : "/auth/sign-in"}>
          {ro ? "Înapoi la autentificare" : "Вернуться ко входу"}
        </Link>
      </section>
    </main>
  );
}
