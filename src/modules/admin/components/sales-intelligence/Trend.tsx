import { useId, useMemo, useState } from "react";
import type { Display } from "../../sales-labels";
import type { DayPair, Measure, Value } from "../../types/sales-intelligence";
import s from "./dashboard.module.css";

// Gaps break both strokes and the accumulated series. The next known daily
// observation must never be treated as the missing day's contribution.
export function series(days: DayPair[], metric: Measure, daily: boolean) {
  function values(side: "current" | "previous") {
    let total: Value = 0;
    return days.map((d) => {
      const value = d[side]?.[metric] ?? null;
      if (daily) return value;
      if (value === null || total === null) return (total = null);
      total += value;
      return total;
    });
  }
  const current = values("current"),
    previous = values("previous");
  const max = Math.max(
    1,
    ...current.map((v) => v ?? 0),
    ...previous.map((v) => v ?? 0),
  );
  const unit = Math.pow(10, Math.floor(Math.log10(max / 4)));
  const step = Math.max(
    metric === "orders" ? 1 : 0,
    Math.ceil(max / (4 * unit)) * unit,
  );
  const x = (i: number) =>
    days.length > 1 ? (100 * i) / (days.length - 1) : 50;
  const y = (n: number) => 100 - (25 * n) / step;
  function strokes(items: Value[]) {
    const groups: { start: number; end: number; points: string[] }[] = [];
    items.forEach((v, i) => {
      if (v === null) return;
      if (!i || items[i - 1] === null)
        groups.push({ start: i, end: i, points: [] });
      const line = groups[groups.length - 1];
      line.end = i;
      line.points.push(x(i) + "," + y(v));
    });
    return groups;
  }
  return {
    current,
    previous,
    x,
    y,
    step,
    lines: strokes(current),
    past: strokes(previous),
  };
}

type Props = {
  f: Display;
  days: DayPair[];
  metric: Measure;
  daily: boolean;
  setMode: (daily: boolean) => void;
  setMetric: (m: Measure) => void;
};
export function Trend({ f, days, metric, daily, setMode, setMetric }: Props) {
  const { t, date, num, mdl } = f;
  const [focus, setFocus] = useState<number | null>(null);
  const fill = useId().replace(/:/g, "");
  const g = useMemo(() => series(days, metric, daily), [days, metric, daily]);
  const last = g.lines.at(-1)?.end;
  const i = Math.min(focus ?? days.length - 1, days.length - 1);
  const format = metric === "orders" ? num : mdl;
  const tooltip = (["current", "previous"] as const).map((key) => {
    const d = days[i]?.[key];
    return {
      key,
      date: d ? date(d.date, true) : "—",
      value: format(g[key][i] ?? null),
    };
  });
  const labels = [
    ...new Set(
      [0, 1, 2, 3, 4].map((n) => Math.round(((days.length - 1) * n) / 4)),
    ),
  ];
  return (
    <section className={s.panel}>
      <div className={s.heading}>
        <h2>{t.trend}</h2>
        <div className={s.toggle} role="group" aria-label={t.units}>
          {(["amount", "orders"] as const).map((key) => (
            <button
              type="button"
              key={key}
              aria-pressed={metric === key}
              onClick={() => setMetric(key)}
            >
              {key === "amount" ? "MDL" : t.orders}
            </button>
          ))}
        </div>
      </div>
      <div className={s.legend}>
        <span>{t.current}</span>
        <span>{t.previous}</span>
      </div>
      {g.lines.length + g.past.length === 0 ? (
        <p className={s.noPlot}>{t.unknown}</p>
      ) : (
        <div className={s.plot}>
          <div className={s.axis}>
            {[4, 3, 2, 1, 0].map((n) => (
              <span key={n}>{num(g.step * n, g.step < 1 ? 2 : 0)}</span>
            ))}
          </div>
          <div
            className={s.graph}
            onPointerMove={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              setFocus(
                Math.round(
                  Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) *
                    (days.length - 1),
                ),
              );
            }}
            onPointerLeave={(e) => {
              if (e.pointerType === "mouse") setFocus(null);
            }}
          >
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id={fill} x2="0" y2="1">
                  <stop stopColor="var(--si-blue)" stopOpacity=".17" />
                  <stop
                    offset="1"
                    stopColor="var(--si-blue)"
                    stopOpacity=".015"
                  />
                </linearGradient>
              </defs>
              {[0, 25, 50, 75, 100].map((y) => (
                <line
                  key={y}
                  x2="100"
                  y1={y}
                  y2={y}
                  stroke="var(--si-edge)"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              {g.lines.map((l) => (
                <polygon
                  key={l.start}
                  points={[
                    g.x(l.start) + ",100",
                    ...l.points,
                    g.x(l.end) + ",100",
                  ].join(" ")}
                  fill={"url(#" + fill + ")"}
                />
              ))}
              {g.past.map((l) => (
                <polyline
                  key={l.start}
                  points={l.points.join(" ")}
                  vectorEffect="non-scaling-stroke"
                  fill="none"
                  stroke="var(--si-past)"
                  strokeWidth="2"
                  strokeDasharray="6 5"
                />
              ))}
              {g.lines.map((l) => (
                <polyline
                  key={l.start}
                  points={l.points.join(" ")}
                  vectorEffect="non-scaling-stroke"
                  strokeLinejoin="round"
                  fill="none"
                  stroke="var(--si-blue)"
                  strokeWidth="2.75"
                />
              ))}
            </svg>
            {(["previous", "current"] as const).map((side) =>
              (side === "current" ? g.lines : g.past).map((l) => {
                const v = g[side][l.end];
                if (
                  v === null ||
                  (l.start !== l.end && (side === "previous" || last !== l.end))
                )
                  return null;
                return (
                  <i
                    key={side + l.end}
                    className={s.point}
                    style={{
                      left: g.x(l.end) + "%",
                      top: g.y(v) + "%",
                      background:
                        side === "current"
                          ? "var(--si-blue)"
                          : "var(--si-past)",
                    }}
                  />
                );
              }),
            )}
            {focus !== null && i >= 0 && (
              <>
                <div className={s.hair} style={{ left: g.x(i) + "%" }} />
                <div
                  className={s.tip}
                  role="tooltip"
                  style={{ [g.x(i) > 50 ? "right" : "left"]: "0" }}
                >
                  {tooltip.map((item) => (
                    <div key={item.key}>
                      <span>{item.date}</span>
                      <b>{item.value}</b>
                    </div>
                  ))}
                </div>
              </>
            )}
            <input
              aria-label={t.choose}
              aria-valuetext={tooltip
                .map((v) => v.date + " " + v.value)
                .join(", ")}
              type="range"
              min={0}
              max={days.length - 1}
              value={i}
              onChange={(e) => setFocus(Number(e.target.value))}
              onFocus={() => setFocus(i)}
              onBlur={() => setFocus(null)}
              onPointerDown={(e) => {
                const b = e.currentTarget.getBoundingClientRect();
                setFocus(
                  Math.round(
                    (days.length - 1) *
                      Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)),
                  ),
                );
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") setFocus(null);
              }}
            />
            <div className={s.dates}>
              {labels.map((n) => {
                const d = days[n]?.current;
                return (
                  <span key={n} style={{ left: g.x(n) + "%" }}>
                    {d ? date(d.date) : "—"}
                  </span>
                );
              })}
            </div>
          </div>
        </div>
      )}
      <div className={s.chartBottom}>
        <span>{metric === "orders" ? t.count : "MDL"}</span>
        <div className={s.toggle} role="group" aria-label={t.mode}>
          <button
            type="button"
            aria-pressed={!daily}
            onClick={() => setMode(false)}
          >
            {t.running}
          </button>
          <button
            type="button"
            aria-pressed={daily}
            onClick={() => setMode(true)}
          >
            {t.daily}
          </button>
        </div>
      </div>
    </section>
  );
}
