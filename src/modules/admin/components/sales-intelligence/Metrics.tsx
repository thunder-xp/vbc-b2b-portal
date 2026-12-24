import {
  Action,
  Delta,
  Indicators,
  Line,
  Panel,
  segmentLink,
  type View,
} from "./parts";
import { stages, type Segment } from "../../types/sales-intelligence";
import s from "./dashboard.module.css";

export function Conversion(v: View) {
  const { r, f } = v;
  const { t, num, pct } = f;
  const m = r.metrics.conversion;
  return (
    <>
      <div className={s.halves}>
        <Panel title={t.activity}>
          <Indicators view={v} conversion />
          <Line label={t.rate} value={pct(m.current)} />
          <Line label={t.previous} value={pct(m.previous)} />
        </Panel>
        <Panel title={t.fromView}>
          {r.cohorts.length === 0 && <p>{t.unknown}</p>}
          {r.cohorts.map((row) => (
            <div key={row.window} className={s.cohort}>
              <h3>
                {row.window === 1
                  ? t.day
                  : row.window === 7
                    ? t.week
                    : t.within30}
              </h3>
              {(["current", "previous"] as const).map((key) => {
                const item = row[key];
                return (
                  <div key={key}>
                    <span>{key === "current" ? t.now : t.before}</span>
                    <span>
                      {num(item.buyers)} {t.of} {num(item.eligible)}
                    </span>
                    <b>{pct(item.percent)}</b>
                  </div>
                );
              })}
            </div>
          ))}
        </Panel>
      </div>
      <Panel title={t.stage}>
        {r.partialTelemetry && (
          <p role="status" className={s.gold}>
            {t.partial}
          </p>
        )}
        <div className={s.tableWrap}>
          <table>
            <thead>
              <tr>
                {[t.event, t.now, t.before, t.change].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {stages.map((key) => {
                const m = r.events[key];
                return (
                  <tr key={key}>
                    <th scope="row">{key === "repeat" ? t.reorder : t[key]}</th>
                    <td>{num(m.current)}</td>
                    <td>{num(m.previous)}</td>
                    <td>
                      <Delta f={f} value={m.change} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}

export function Retention(v: View) {
  const { r, f } = v;
  const { t, num, pct, mdl } = f;
  const cards = [
    [
      "retained",
      t.retention,
      pct(r.retention),
      num(r.counts.retained) +
        " " +
        t.of +
        " " +
        num(r.metrics.buyers.previous) +
        " " +
        t.people,
    ],
    ["lost", t.lost, num(r.counts.lost), t.missed],
    ["added", t.added, num(r.counts.added), t.relative],
    ["buyers", t.frequency, num(r.metrics.frequency.current, 1), t.perBuyer],
  ] as const;
  const row = (segment: Segment, label: string) => (
    <Line
      label={label}
      value={num(r.counts[segment])}
      click={segmentLink(v, segment)}
    />
  );
  return (
    <>
      <div className={s.cards}>
        {cards.map(([segment, label, value, hint]) => (
          <Action
            key={segment}
            className={s.card}
            click={segmentLink(v, segment)}
          >
            <span>{label}</span>
            <strong>{value}</strong>
            <small>{hint}</small>
          </Action>
        ))}
      </div>
      <div className={s.halves}>
        <Panel title={t.stayed}>
          {r.retention !== null && (
            <div className={s.stack}>
              <i style={{ width: r.retention + "%" }} />
            </div>
          )}
          {row("retained", t.retained)}
          {row("lost", t.missed)}
          {row("lostViewed", t.lostViewed)}
          {row("lostIdle", t.lostIdle)}
        </Panel>
        <Panel title={t.purchases}>
          {row("retained", t.staying)}
          {row("added", t.joined)}
          {row("repeat", t.twice)}
        </Panel>
      </div>
      <Panel title={t.frequencyTitle}>
        {(["frequency", "average", "largest"] as const).map((key) => {
          const m = r.metrics[key];
          const format =
            key === "frequency"
              ? (n: number | null) => num(n, 2)
              : key === "average"
                ? mdl
                : pct;
          return (
            <Line
              key={key}
              label={key === "frequency" ? t.per : t[key]}
              value={
                <>
                  <span className={s.muted}>{format(m.previous)} → </span>
                  {format(m.current)}
                </>
              }
            />
          );
        })}
      </Panel>
    </>
  );
}
