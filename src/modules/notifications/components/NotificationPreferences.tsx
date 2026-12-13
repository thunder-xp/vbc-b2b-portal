"use client";

import { Check, Lock } from "lucide-react";
import { useState, useTransition } from "react";

import { recordBehaviorInteraction } from "../../behavior-analytics/components";
import { OPPORTUNITY_TYPES } from "../../commercial-opportunities/types";
import { notificationCopy, usePartnerLocale } from "../../partner-locale";
import { setNotificationPreferenceAction } from "../actions/notification.actions";
import type { NotificationChoice, PartnerCommunicationPreference } from "../types";

const groupKeys = {
  orders: "groupOrders",
  shipments: "groupShipments",
  company_access: "groupAccess",
  products: "groupProducts",
  commercial: "groupCommercial",
  documents: "groupDocuments",
  service: "groupService",
  support: "groupSupport",
  installation: "groupInstallation",
  finance: "groupFinance",
} as const;

export function NotificationPreferences({ preferences }: { preferences: PartnerCommunicationPreference[] }) {
  const copy = notificationCopy(usePartnerLocale());
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<{ section: string; success: boolean } | null>(null);
  const optional = preferences.filter((item) => item.category === "commercial" || item.category === "optional");
  const commercial = preferences.find((item) => item.category === "commercial");

  function update(section: string, preference: PartnerCommunicationPreference, choice: NotificationChoice, enabled: boolean) {
    setResult(null);
    startTransition(async () => {
      const { eventGroup } = preference;
      const response = await setNotificationPreferenceAction(eventGroup, choice, enabled);
      setResult({ section, success: response.success });
      if (response.success) {
        recordBehaviorInteraction({
          eventName: "notification_preferences_updated",
          route: "/cabinet/notifications/settings",
          sourceSurface: "notification_settings",
          metadataSafe: { eventGroup },
        });
      }
    });
  }

  function feedback(section: string) {
    if (result?.section !== section) return null;
    return result.success
      ? <p role="status" className="mt-2 flex items-center gap-1 text-sm text-emerald-700"><Check aria-hidden="true" size={15} />{copy.saved}</p>
      : <p role="alert" className="mt-2 text-sm text-rose-700">{copy.saveError}</p>;
  }

  return (
    <div className="space-y-4">
      <section className="rounded-md border border-zinc-200 bg-white p-4 sm:p-5">
        <h2 className="font-semibold text-zinc-950">{copy.optional}</h2>
        <p className="mt-1 text-sm text-zinc-600">{copy.dailyLimitHelp}</p>
        <div className="mt-3 divide-y divide-zinc-100">
          {optional.map((preference) => {
            const name = copy[groupKeys[preference.eventGroup]];
            return (
              <fieldset key={preference.eventGroup} className="grid items-center gap-x-3 py-2 text-sm sm:grid-cols-[1fr_auto_1.4fr]" disabled={pending}>
                <legend className="sr-only">{name}</legend>
                <span className="font-medium text-zinc-900">{name}</span>
                <label className="inline-flex min-h-11 cursor-pointer items-center gap-2">
                  <input type="checkbox" className="size-4 shrink-0 accent-emerald-700" checked={preference.inAppEnabled}
                    aria-label={`${name} · ${copy.inApp}`}
                    onChange={(event) => update("optional", preference, "in_app", event.target.checked)} />
                  {copy.inApp}
                </label>
                <label className="inline-flex min-h-11 items-center gap-2 text-zinc-700 has-disabled:text-zinc-500">
                  <input type="checkbox" className="size-4 shrink-0 accent-emerald-700" checked={preference.limitDaily}
                    aria-label={`${name} · ${copy.dailyLimit}`} disabled={!preference.inAppEnabled}
                    onChange={(event) => update("optional", preference, "limit_daily", event.target.checked)} />
                  {copy.dailyLimit}
                </label>
              </fieldset>
            );
          })}
        </div>
        {feedback("optional")}
      </section>
      {commercial && (
        <section className="rounded-md border border-zinc-200 bg-white p-4 sm:p-5">
          <h2 className="font-semibold text-zinc-950">{copy.recommendations}</h2>
          <p className="mt-1 text-sm text-zinc-600">{copy.recommendationsHelp}</p>
          <div className="mt-2 grid gap-x-4 sm:grid-cols-2">
            {OPPORTUNITY_TYPES.map((type) => (
              <label key={type} className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm text-zinc-800">
                <input type="checkbox" className="size-4 shrink-0 accent-emerald-700" disabled={pending}
                  checked={!commercial.disabledOpportunities.includes(type)}
                  onChange={(event) => update("recommendations", commercial, type, event.target.checked)} />
                {copy[type]}
              </label>
            ))}
          </div>
          {feedback("recommendations")}
        </section>
      )}
      <section className="grid gap-4 rounded-md border border-zinc-200 bg-white p-4 text-sm sm:grid-cols-2 sm:p-5">
        {(["transactional", "system"] as const).map((category) => (
          <div key={category}>
            <h2 className="flex items-center gap-1.5 font-semibold text-zinc-950">
              <Lock aria-hidden="true" size={15} />{copy[category]}
            </h2>
            <p className="mt-1 text-zinc-600">
              {preferences.filter((item) => item.category === category).map((item) => copy[groupKeys[item.eventGroup]]).join(" · ")}
            </p>
            <p className="mt-1 text-emerald-700">{copy.enabled}</p>
          </div>
        ))}
        <div className="border-t border-zinc-100 pt-3 sm:col-span-2">
          <h2 className="font-semibold text-zinc-950">{copy.marketing}</h2>
          <p className="mt-1 text-zinc-600">{copy.externalChannels}</p>
        </div>
      </section>
    </div>
  );
}
