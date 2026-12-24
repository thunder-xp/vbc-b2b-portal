import { reconciliationTone } from "../../types/sales-intelligence";
import { Action, Bar, Line, Panel, type View } from "./parts";
import { Diagnostics } from "./Tables";
import s from "./dashboard.module.css";

export function ReconciliationTab(v: View) {
  const { r, f, go } = v;
  const { t, num, mdl, pct } = f;
  const m = r.reconciliation;
  const tone = reconciliationTone(r);
  const message =
    m.historyImport === "failed"
      ? t.failed
      : tone === "critical"
        ? t.critical
        : tone === "matched"
          ? t.matched
          : tone === "partial"
            ? t.pending
            : t.insufficient;
  const filter = (issue: string | null) =>
    m.diagnostics
      ? () => go({ issue, docpage: null }, "si-diagnostics")
      : undefined;
  return (
    <>
      <p role="status" className={s[tone]}>
        {message} {m.netShipments === null ? t.unconfirmed : ""}
      </p>
      <div className={s.cards}>
        <Action click={filter(null)} className={s.card}>
          <span>{t.portal}</span>
          <strong>{num(r.metrics.orders.current)}</strong>
        </Action>
        <div className={s.card}>
          <span>{t.linked}</span>
          <strong>{num(m.linked)}</strong>
          <small>{pct(m.linkedShare)}</small>
        </div>
        <Action click={filter("missing")} className={s.card}>
          <span>{t.missing}</span>
          <strong>{num(m.missing)}</strong>
          <small>{mdl(m.missingAmount)}</small>
        </Action>
        <div className={s.card}>
          <span>{t.invoice}</span>
          <strong>{num(m.invoiced)}</strong>
          <small>
            {t.companies} · {num(m.invoicedCompanies)}
          </small>
        </div>
      </div>
      <div className={s.halves}>
        <Panel title={t.matching}>
          <Line label={t.direct} value={num(m.direct)} />
          <Line label={t.additional} value={num(m.additional)} />
          <Line
            label={t.unmatched}
            value={num(m.missing)}
            click={filter("missing")}
          />
          {(["technical", "attributed"] as const).map((key) => (
            <div key={key} className={s.breakdown}>
              <h3>{key === "technical" ? t.source : t.attribution}</h3>
              {!m[key].length && <small>{t.unknown}</small>}
              {m[key].map((item) => (
                <div key={item.label}>
                  <Line label={item.label} value={num(item.count)} />
                  <Bar share={item.share} />
                </div>
              ))}
            </div>
          ))}
          <small>{t.channel}</small>
        </Panel>
        <Panel title={t.amounts}>
          <Line label={t.total} value={mdl(r.metrics.amount.current)} />
          <Line label={t.linkedAmount} value={mdl(m.linkedAmount)} />
          <Line label={t.historicalAmount} value={mdl(m.historicalAmount)} />
          <Line label={t.difference} value={mdl(m.difference)} />
          <Line
            label={t.different}
            value={num(m.differentOrders) + " " + t.of + " " + num(m.linked)}
            click={filter("difference")}
          />
          <h3>{t.net}</h3>
          <p className={s.muted}>
            {m.netShipments === null ? t.unknown : mdl(m.netShipments)}
          </p>
        </Panel>
      </div>
      <div id="si-diagnostics">
        <Diagnostics {...v} />
      </div>
    </>
  );
}
