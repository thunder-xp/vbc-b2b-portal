import {
  MousePointerClick,
  ShoppingCart,
  UsersRound,
  Wallet,
} from "lucide-react";
import {
  Action,
  CountRow,
  Delta,
  Indicators,
  Jump,
  Panel,
  segmentLink,
  type View,
} from "./parts";
import { Trend } from "./Trend";
import s from "./dashboard.module.css";

export function Overview(v: View) {
  const { f, r, q, go } = v;
  const { t, num, pct, mdl } = f;
  const icons = {
    amount: Wallet,
    orders: ShoppingCart,
    buyers: UsersRound,
    conversion: MousePointerClick,
  };
  const metric = q.get("metric") === "orders" ? "orders" : "amount";
  const shares = r.concentration;
  const buyers = r.metrics.buyers.current;
  const rank = segmentLink(v, "buyers");
  const segments = () =>
    go({ tab: "partners", segment: null, company: null, page: null });
  const convert = () => go({ tab: "conversion" });
  return (
    <>
      <div className={s.cards}>
        {(["amount", "orders", "buyers", "conversion"] as const).map((key) => {
          const Icon = icons[key];
          const m = r.metrics[key];
          const format =
            key === "amount" ? mdl : key === "conversion" ? pct : num;
          return (
            <button
              type="button"
              className={s.card}
              key={key}
              data-feature={key === "amount"}
              onClick={
                key === "buyers"
                  ? segments
                  : key === "conversion"
                    ? convert
                    : () => go({ metric: key }, "si-trend")
              }
            >
              <span>
                {t[key]} <Icon size={20} aria-hidden />
              </span>
              <strong>{format(m.current)}</strong>
              <small>
                <Delta f={f} value={m.change} points={key === "conversion"} />
                <span>
                  {t.was}{" "}
                  {key === "conversion" ? pct(m.previous) : num(m.previous)}
                </span>
              </small>
            </button>
          );
        })}
      </div>
      <div className={s.wide} id="si-trend">
        <Trend
          f={f}
          days={r.days}
          metric={metric}
          daily={q.get("mode") === "daily"}
          setMetric={(metric) => go({ metric })}
          setMode={(daily) => go({ mode: daily ? "daily" : null })}
        />
        <Panel
          title={t.reach}
          action={<Jump click={convert} label={t.funnel} />}
        >
          <Indicators view={v} />
          <small>
            {r.counts.access !== null
              ? t.shareOf + " " + num(r.counts.access) + " " + t.eligible
              : t.unknown}
          </small>
        </Panel>
      </div>
      <div className={s.halves}>
        <Panel
          title={t.demand}
          action={<Jump click={segments} label={t.segments} />}
        >
          <CountRow
            view={v}
            segment="history"
            title={t.history}
            hint={t.historyHint}
            tone="sky"
          />
          <CountRow
            view={v}
            segment="noHistory"
            title={t.noHistory}
            hint={t.noHistoryHint}
            tone="gold"
          />
          <CountRow
            view={v}
            segment="risk"
            title={t.risk}
            hint={t.riskHint}
            tone="red"
          />
        </Panel>
        <Panel
          title={t.concentration}
          action={<Jump click={rank} label={t.ranking} />}
        >
          {buyers !== null &&
          buyers > 0 &&
          shares.top !== null &&
          shares.first !== null &&
          (buyers === 1 || shares.next !== null) &&
          (buyers <= 3 || shares.others !== null) ? (
            <Action className={s.pieGroup} click={rank}>
              <span
                className={s.pie}
                style={{
                  background:
                    "conic-gradient(var(--si-blue) " +
                    shares.first +
                    "%, var(--si-sky) 0 " +
                    shares.top +
                    "%, var(--si-edge) 0)",
                }}
              >
                <span>
                  <b>{pct(shares.top)}</b>
                  <small>
                    {t.top}-{Math.min(3, buyers)}
                  </small>
                </span>
              </span>
              <span className={s.key}>
                <span>
                  {t.first}
                  <b>{pct(shares.first)}</b>
                </span>
                {buyers > 1 && (
                  <span>
                    {buyers === 2 ? t.second : t.next}
                    <b>{pct(shares.next)}</b>
                  </span>
                )}
                {buyers > 3 && (
                  <span>
                    {t.others}
                    <b>{pct(shares.others)}</b>
                  </span>
                )}
              </span>
            </Action>
          ) : (
            <p>{t.unknown}</p>
          )}
          <div className={s.summary}>
            <span>{t.average}</span>
            <b>{mdl(r.metrics.average.current)}</b>
            <Delta f={f} value={r.metrics.average.change} />
          </div>
        </Panel>
      </div>
    </>
  );
}
