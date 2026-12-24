import type { ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import type { Display } from "../../sales-labels";
import type {
  SalesReport,
  Segment,
  Value,
} from "../../types/sales-intelligence";
import s from "./dashboard.module.css";

export type Navigation = (
  patch: Record<string, string | null>,
  anchor?: string,
) => void;
export type View = {
  f: Display;
  r: SalesReport;
  q: URLSearchParams;
  go: Navigation;
};
export function segmentLink({ go, r }: View, segment: Segment) {
  if (!r.partners) return;
  return () =>
    go(
      {
        tab: "partners",
        segment,
        company: null,
        page: null,
        sort: null,
        dir: null,
      },
      "si-ranking",
    );
}
export function Panel({
  title,
  action,
  children,
  id,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  id?: string;
}) {
  return (
    <section className={s.panel} id={id}>
      <div className={s.heading}>
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
export function Jump({ label, click }: { label: string; click?: () => void }) {
  return click ? (
    <button type="button" className={s.jump} onClick={click}>
      {label}
      <ArrowUpRight size={16} aria-hidden />
    </button>
  ) : null;
}
export function Action({
  children,
  click,
  className,
}: {
  children: ReactNode;
  click?: () => void;
  className: string;
}) {
  return click ? (
    <button type="button" className={className} onClick={click}>
      {children}
    </button>
  ) : (
    <div className={className}>{children}</div>
  );
}
export function Delta({
  f,
  value,
  points = false,
}: {
  f: Display;
  value: Value;
  points?: boolean;
}) {
  if (value === null) return <span className={s.neutral}>—</span>;
  const Icon = value > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={value === 0 ? s.neutral : value > 0 ? s.positive : s.negative}
    >
      {value !== 0 && (
        <>
          <Icon size={15} aria-hidden />
          <span className={s.sr}>{value > 0 ? "+" : "−"}</span>
        </>
      )}
      {points
        ? f.num(Math.abs(value), 1) + " " + f.t.points
        : f.pct(Math.abs(value))}
    </span>
  );
}
export function Line({
  label,
  value,
  click,
}: {
  label: string;
  value: ReactNode;
  click?: () => void;
}) {
  return (
    <Action className={s.line} click={click}>
      <span>{label}</span>
      <b>{value}</b>
    </Action>
  );
}
export function Bar({ share }: { share: Value }) {
  return share === null ? null : (
    <span className={s.bar}>
      <i style={{ width: Math.min(100, Math.max(0, share)) + "%" }} />
    </span>
  );
}
export function Indicators({
  view,
  conversion = false,
}: {
  view: View;
  conversion?: boolean;
}) {
  const { f, r } = view;
  const { t } = f;
  const keys = conversion
    ? (["active", "viewed", "buyers", "repeat"] as const)
    : (["access", "active", "viewed", "buyers", "repeat"] as const);
  return (
    <div className={s.indicators}>
      {keys.map((k) => {
        const share =
          conversion && k !== "access" ? r.conversionShare[k] : r.reachShare[k];
        return (
          <Action key={k} className={s.indicator} click={segmentLink(view, k)}>
            <span>
              {k === "buyers" ? (conversion ? t.confirmed : t.ordered) : t[k]}
            </span>
            <b>{f.num(r.counts[k])}</b>
            <span>{f.pct(share)}</span>
            <Bar share={share} />
          </Action>
        );
      })}
    </div>
  );
}
export function CountRow({
  view,
  segment,
  title,
  hint,
  tone,
}: {
  view: View;
  segment: Segment;
  title: string;
  hint: string;
  tone: "sky" | "gold" | "red";
}) {
  return (
    <Action className={s.reason} click={segmentLink(view, segment)}>
      <b className={s[tone]}>{view.f.num(view.r.counts[segment])}</b>
      <span>
        <strong>{title}</strong>
        <small>{hint}</small>
      </span>
    </Action>
  );
}
