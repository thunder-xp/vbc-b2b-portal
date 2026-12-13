import { ArrowRight, LifeBuoy } from "lucide-react";
import Link from "next/link";

import { supportCopy, supportFormCopy, supportStatusLabel, type PartnerLocale } from "../partner-locale";
import { compactActionClassName } from "../platform-ui/action-styles";
import type { SupportDashboardItem } from "./types";

export function SupportDashboardBlock({ items, locale = "ru" }: { items: SupportDashboardItem[]; locale?: PartnerLocale }) {
  const copy = supportCopy(locale);
  return (
    <section aria-labelledby="dashboard-support" className="min-w-0 rounded-xl border border-zinc-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <h2 className="flex items-center gap-2 text-base font-semibold text-zinc-950" id="dashboard-support">
          <LifeBuoy aria-hidden="true" className="size-5 shrink-0 text-emerald-700" />{copy.title}
        </h2>
        <Link className={compactActionClassName.textLink} href="/cabinet/support" prefetch={false}>
          {copy.allTickets}<ArrowRight aria-hidden="true" className="size-3.5" />
        </Link>
      </div>
      {items.length ? (
        <ul className="mt-2 divide-y divide-zinc-100">
          {items.slice(0, 2).map((item) => (
            <li className="pt-2" key={item.id}>
              <p className="text-sm font-semibold text-zinc-950 [overflow-wrap:anywhere]">{item.ticketNumber}</p>
              <p className="mt-1 text-xs text-zinc-600">
                {supportStatusLabel(locale, item.status)}
                {item.status === "waiting_for_partner" ? ` · ${copy.reply}` : null}
                {item.status === "solution_proposed" ? ` · ${supportFormCopy(locale).confirmSolution}` : null}
              </p>
              <Link className={compactActionClassName.textLink} href={item.href} prefetch={false}>
                {copy.openTicket}<ArrowRight aria-hidden="true" className="size-3.5" />
              </Link>
            </li>
          ))}
        </ul>
      ) : <p className="mt-1 text-sm text-zinc-600">{copy.description}</p>}
    </section>
  );
}
