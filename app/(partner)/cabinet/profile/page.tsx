import { getCurrentProfileAction } from "@/src/modules/access-control/actions/current-profile.action";
import { ProfileForm } from "@/src/modules/access-control/components/onboarding";
import { EmptyState } from "@/src/modules/partner-cabinet/components";
import { getPartnerLocale } from "@/src/modules/partner-locale/server";
import { BusinessPhoneEnrollmentLink } from "@/src/modules/quick-auth/components/BusinessPhoneEnrollmentLink";
import { createBusinessProfilePhoneStateService } from "@/src/modules/quick-auth/enrollment.factory";
import { isBusinessPhoneOtpEnabled } from "@/src/modules/quick-auth/factory";
import { redirect } from "next/navigation";

export default async function CabinetProfilePage() {
  const [profileResult, locale] = await Promise.all([getCurrentProfileAction(), getPartnerLocale()]);

  if (!profileResult.success) {
    redirect("/auth/sign-in");
  }

  if (!profileResult.data) {
    return (
      <EmptyState
        actionHref="/onboarding/profile"
        actionLabel={locale === "ro" ? "Creează profilul" : "Создать профиль"}
        message={locale === "ro" ? "Creați profilul pentru a accesa cabinetul partenerului." : "Создайте профиль для доступа в кабинет партнёра."}
        title={locale === "ro" ? "Este necesar un profil" : "Требуется профиль"}
      />
    );
  }

  const phoneState = await createBusinessProfilePhoneStateService().resolveCurrent();
  if (!phoneState) redirect(`/auth/sign-in?lang=${locale}`);

  return (
    <div className="grid gap-5">
      <ProfileForm
        locale={locale}
        phoneStatus={
          <BusinessPhoneEnrollmentLink
            canEnroll={isBusinessPhoneOtpEnabled()}
            locale={locale}
            returnTo="/cabinet/profile"
            state={phoneState.state}
          />
        }
        profile={profileResult.data}
      />
    </div>
  );
}
