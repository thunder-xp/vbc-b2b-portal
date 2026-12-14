import { ensureCurrentProfileAction } from "@/src/modules/access-control/actions/current-profile.action";
import { getAuthenticatedUser } from "@/src/modules/access-control/actions/service-factory";
import { UnauthenticatedError } from "@/src/modules/access-control/services";
import {
  OnboardingStateCard,
} from "@/src/modules/access-control/components/onboarding";
import { getPartnerLocale } from "@/src/modules/partner-locale/server";
import { redirect } from "next/navigation";

export default async function OnboardingProfilePage() {
  let user;
  try {
    user = await getAuthenticatedUser();
  } catch (error) {
    if (error instanceof UnauthenticatedError) redirect("/auth/sign-in");
    throw error;
  }

  if (user.registrationIntent === "agent") {
    redirect(`/become-partner/agent?lang=${user.preferredRegistrationLocale ?? "ru"}`);
  }

  const profileResult = await ensureCurrentProfileAction();
  if (!profileResult.success) {
    const ro = (await getPartnerLocale()) === "ro";
    return (
      <main className="min-h-screen bg-zinc-50 px-6 py-12 text-zinc-950">
        <div className="mx-auto w-full max-w-3xl">
          <OnboardingStateCard
            message={ro ? "Nu am putut pregăti profilul. Încercați din nou." : "Не удалось подготовить профиль. Попробуйте ещё раз."}
            primaryHref="/onboarding/profile"
            primaryLabel={ro ? "Reîncearcă" : "Повторить"}
            secondaryHref="/auth/sign-in"
            secondaryLabel={ro ? "Autentifică-te din nou" : "Войти снова"}
            title={ro ? "Configurarea profilului" : "Настройка профиля"}
          />
        </div>
      </main>
    );
  }
  redirect("/onboarding/access-request");
}
