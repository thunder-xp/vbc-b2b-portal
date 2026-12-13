import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { House, LayoutGrid, ScanSearch, Presentation } from "lucide-react";
import { PartnerLocaleProvider } from "@/src/modules/partner-locale";
import { UserMenu } from "@/src/modules/partner-cabinet/components/UserMenu";
import { presentationSession } from "@/src/modules/customer-presentation/session";
import { presentationCookie } from "@/src/modules/customer-presentation/modes";
import { CustomerSearch } from "@/src/modules/customer-presentation/CustomerSearch";
import { SelectionLinks, SelectionProvider, QuotePreview } from "@/src/modules/customer-presentation/Selection";
import { PresentationBoundary } from "@/src/modules/customer-presentation/PresentationBoundary";
import { CustomerCatalog } from "@/src/modules/customer-presentation/CustomerCatalog";
import { partnerAppearance } from "@/src/modules/partner-cabinet/components/appearance";
import "@/src/modules/partner-cabinet/components/appearance.css";
import "./presentation.css";

export const metadata = { robots: { index: false, follow: false } };

export default async function Showroom({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!(await cookies()).has(presentationCookie)) redirect("/cabinet");
  const [session, params] = await Promise.all([presentationSession(), searchParams]);
  if (!session?.mode) redirect("/showroom/reset");
  const { locale, context, mode, scope, prices, proposals, catalog } = session;
  const { userDisplayName, companyName, companyLogoUrl } = context;
  const appearance = await partnerAppearance(context.userId);
  const ro = locale === "ro";
  const view = typeof params.view === "string" ? params.view : "home";
  const search = String(params.search || params.q || "").slice(0, 100);
  const allowed = proposals && prices && catalog;
  const locked =
    !catalog ||
    !["home", "catalog", "quick", "product", "compare", "quote"].includes(view) ||
    (view === "quote" && !allowed);
  return (
    <PartnerLocaleProvider locale={locale}>
      <PresentationBoundary />
      <SelectionProvider key={scope} scope={scope} allowed={allowed}>
        <div
          className="cp-shell min-h-screen"
          data-partner-portal
          data-appearance={appearance.choice}
          lang={locale}
        >
          <header className="border-b border-zinc-200 bg-white">
            <div className="cp-width cp-head" data-partner-header>
              <a href="/showroom" className="text-xl font-extrabold tracking-tight text-emerald-800">
                NOVOTECH
              </a>
              <div className="flex min-w-0" data-partner-header-search>
                {catalog && <CustomerSearch initial={search} prices={prices} />}
              </div>
              <div className="flex items-center justify-end gap-3" data-testid="partner-header-actions">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
                  <Presentation size={17} />
                  {ro ? "Prezentare" : "Показ"}
                </span>
                <UserMenu
                  context={{
                    appearance,
                    locale,
                    userDisplayName,
                    userEmail: "",
                    companyName,
                    companyLogoUrl,
                    membershipRole: null,
                  }}
                  mode={mode}
                />
              </div>
            </div>
          </header>
          <main className="cp-width pb-12" data-partner-content>
            <nav className="cp-nav" aria-label={ro ? "Navigare" : "Навигация"}>
              <a href="/showroom" aria-current={view === "home" ? "page" : undefined}>
                <House size={17} />
                {ro ? "Acasă" : "Главная"}
              </a>
              <a href="/showroom?view=catalog" aria-current={view === "catalog" ? "page" : undefined}>
                <LayoutGrid size={17} />
                {ro ? "Catalog" : "Каталог"}
              </a>
              <a href="/showroom?view=quick" aria-current={view === "quick" ? "page" : undefined}>
                <ScanSearch size={17} />
                {ro ? "Selecție rapidă" : "Быстрый подбор"}
              </a>
              <SelectionLinks />
            </nav>
            {locked ? (
              <section className="cp-panel grid gap-3">
                <h1>{ro ? "Secțiune pentru parteneri" : "Раздел для партнёров"}</h1>
                <p>
                  {ro
                    ? "Pentru a continua, selectați Partener în Profil → Setări de afișare."
                    : "Для перехода выберите «Партнёр» в меню «Профиль → Настройки отображения»."}
                </p>
                <a className="cp-action w-fit" href="/showroom">
                  {ro ? "Înapoi la prezentare" : "Вернуться к показу"}
                </a>
              </section>
            ) : view === "quote" ? (
              <QuotePreview />
            ) : (
              <CustomerCatalog
                userId={context.userId}
                access={{ locale, mode, prices, stock: session.stock }}
                view={view}
                search={search}
                params={params}
              />
            )}
          </main>
        </div>
      </SelectionProvider>
    </PartnerLocaleProvider>
  );
}
