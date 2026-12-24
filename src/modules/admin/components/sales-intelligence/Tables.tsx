import type { ReactNode } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import {
  Bar,
  CountRow,
  Delta,
  Line,
  Panel,
  segmentLink,
  type View,
} from "./parts";
import type {
  PartnerRow,
  Reconciliation,
  Segment,
} from "../../types/sales-intelligence";
import s from "./dashboard.module.css";

type Column<T> = {
  key: keyof T & string;
  title: string;
  cell?: (row: T) => ReactNode;
};
function List<T extends { id: string }>({
  view,
  rows,
  columns,
  scope,
}: {
  view: View;
  rows: T[];
  columns: Column<T>[];
  scope: "" | "doc";
}) {
  const { q, go, f } = view;
  const { t } = f;
  const sort = scope + "sort",
    dir = scope + "dir",
    pageKey = scope + "page";
  const key =
    columns.find((c) => c.key === q.get(sort))?.key ??
    columns.find((c) => c.key === "amount")?.key ??
    columns[0].key;
  const desc = q.get(dir) !== "asc";
  const pages = Math.max(1, Math.ceil(rows.length / 10)),
    page = Math.min(
      pages,
      Math.max(1, Math.trunc(Number(q.get(pageKey))) || 1),
    );
  const start = (page - 1) * 10;
  const sorted = [...rows].sort((a, b) => {
    const x = a[key],
      y = b[key];
    if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1;
    return (
      (desc ? -1 : 1) *
      (typeof x === "number" && typeof y === "number"
        ? x - y
        : String(x).localeCompare(String(y), f.locale, { numeric: true }))
    );
  });
  return !rows.length ? (
    <p>{t.empty}</p>
  ) : (
    <>
      <div className={s.tableWrap}>
        <table>
          <thead>
            <tr>
              {!scope && <th>{t.rank}</th>}
              {columns.map((c) => {
                const Icon =
                  key !== c.key ? ArrowUpDown : desc ? ArrowDown : ArrowUp;
                return (
                  <th
                    key={c.key}
                    aria-sort={
                      key !== c.key ? "none" : desc ? "descending" : "ascending"
                    }
                  >
                    <button
                      type="button"
                      onClick={() =>
                        go({
                          [sort]: c.key,
                          [dir]: key === c.key && desc ? "asc" : "desc",
                          [pageKey]: null,
                        })
                      }
                    >
                      {c.title}
                      <Icon size={14} aria-hidden />
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {sorted.slice(start, start + 10).map((row, i) => (
              <tr key={row.id}>
                {!scope && <td>{start + i + 1}</td>}
                {columns.map((c) => (
                  <td key={c.key}>
                    {c.cell ? c.cell(row) : String(row[c.key] ?? "—")}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className={s.pages}>
          <button
            type="button"
            disabled={page === 1}
            aria-label={t.prevPage}
            onClick={() => go({ [pageKey]: String(page - 1) })}
          >
            <ChevronLeft />
          </button>
          <span>
            {page} / {pages}
          </span>
          <button
            type="button"
            disabled={page === pages}
            aria-label={t.nextPage}
            onClick={() => go({ [pageKey]: String(page + 1) })}
          >
            <ChevronRight />
          </button>
        </div>
      )}
    </>
  );
}
export function Partners(v: View) {
  const { r, f, q, go } = v;
  const { t, num, pct } = f;
  const names: Record<Segment, string> = {
    access: t.all,
    active: t.active,
    viewed: t.viewed,
    buyers: t.portalBuyers,
    repeat: t.repeat,
    history: t.viewHistory,
    noHistory: t.viewOnly,
    risk: t.helpRisk,
    cart: t.adding,
    emptySearch: t.emptySearch,
    noViews: t.noViews,
    idle: t.idle,
    retained: t.retained,
    lost: t.missed,
    lostViewed: t.lostViewed,
    lostIdle: t.lostIdle,
    added: t.joined,
  };
  const segment =
    (Object.keys(names) as Segment[]).find((k) => q.get("segment") === k) ??
    "buyers";
  const rows = r.partners?.filter((c) => c.segments.includes(segment));
  const selected = rows?.find((c) => c.id === q.get("company"));
  return (
    <>
      <div className={s.halves}>
        <Panel
          title={t.groups}
          action={
            <small>
              {t.base} · {num(r.counts.access)}
            </small>
          }
        >
          {(["buyers", "history", "noHistory", "noViews", "idle"] as const).map(
            (k) => (
              <Line
                key={k}
                label={names[k]}
                value={num(r.counts[k])}
                click={segmentLink(v, k)}
              />
            ),
          )}
        </Panel>
        <Panel title={t.help}>
          <CountRow
            view={v}
            segment="risk"
            title={t.helpRisk}
            hint={t.contact}
            tone="red"
          />
          <CountRow
            view={v}
            segment="emptySearch"
            title={t.emptySearch}
            hint={t.suggest}
            tone="gold"
          />
          <CountRow
            view={v}
            segment="cart"
            title={t.adding}
            hint={t.assist}
            tone="sky"
          />
          <small>
            {t.noHistory}. {t.overlap}
          </small>
        </Panel>
      </div>
      <Panel
        title={
          selected
            ? t.detail
            : segment === "buyers"
              ? t.rankingTitle
              : t.partners
        }
        id="si-ranking"
        action={
          selected ? (
            <button
              type="button"
              className={s.jump}
              onClick={() => go({ company: null })}
            >
              <ArrowLeft size={16} />
              {t.back}
            </button>
          ) : rows ? (
            <select
              aria-label={t.filter}
              value={segment}
              onChange={(e) =>
                go({ segment: e.target.value, page: null, company: null })
              }
            >
              {(Object.keys(names) as Segment[]).map((k) => (
                <option key={k} value={k}>
                  {names[k]} ({num(r.counts[k])})
                </option>
              ))}
            </select>
          ) : null
        }
      >
        {!rows ? (
          <p>{t.restricted}</p>
        ) : selected ? (
          <div className={s.detail}>
            <h3 data-private="">{selected.name}</h3>
            <Line
              label={t.manager}
              value={<span data-private="">{selected.manager ?? "—"}</span>}
            />
            <Line label="Partner Momentum" value={selected.momentum ?? "—"} />
            {selected.details.map((item) => (
              <Line
                key={item.label}
                label={item.label}
                value={item.value ?? "—"}
              />
            ))}
          </div>
        ) : (
          <List<PartnerRow>
            view={v}
            scope=""
            rows={rows}
            columns={[
              {
                key: "name",
                title: t.company,
                cell: (x) => (
                  <button
                    type="button"
                    className={s.jump}
                    data-private=""
                    onClick={() => go({ company: x.id }, "si-ranking")}
                  >
                    {x.name}
                  </button>
                ),
              },
              {
                key: "manager",
                title: t.manager,
                cell: (x) => <span data-private="">{x.manager ?? "—"}</span>,
              },
              { key: "previousOrders", title: t.previousOrders },
              { key: "orders", title: t.currentOrders },
              {
                key: "amount",
                title: t.sum,
                cell: (x) => <b>{num(x.amount)}</b>,
              },
              {
                key: "share",
                title: t.share,
                cell: (x) => (
                  <>
                    {pct(x.share)}
                    <Bar share={x.share} />
                  </>
                ),
              },
              {
                key: "change",
                title: t.delta,
                cell: (x) => <Delta value={x.change} f={f} />,
              },
              { key: "momentum", title: "Partner Momentum" },
            ]}
          />
        )}
      </Panel>
    </>
  );
}
export function Diagnostics(v: View) {
  const { f, q, go, r } = v;
  const { t, num } = f;
  const items = r.reconciliation.diagnostics;
  const filter = q.get("issue");
  return (
    <Panel
      title={t.diagnostics}
      action={
        items && (
          <select
            aria-label={t.reason}
            value={filter ?? ""}
            onChange={(e) =>
              go({ issue: e.target.value || null, docpage: null })
            }
          >
            <option value="">{t.total}</option>
            <option value="missing">{t.missing}</option>
            <option value="difference">{t.different}</option>
          </select>
        )
      }
    >
      {items ? (
        <List<NonNullable<Reconciliation["diagnostics"]>[number]>
          view={v}
          scope="doc"
          rows={items.filter((x) =>
            filter === "missing"
              ? !x.attribution
              : filter === "difference"
                ? x.difference !== null && x.difference !== 0
                : true,
          )}
          columns={[
            {
              key: "order",
              title: t.order,
              cell: (x) => <span data-private="">{x.order}</span>,
            },
            {
              key: "company",
              title: t.company,
              cell: (x) => <span data-private="">{x.company}</span>,
            },
            { key: "reason", title: t.reason },
            { key: "technical", title: t.source },
            { key: "attribution", title: t.attribution },
            {
              key: "difference",
              title: t.difference,
              cell: (x) => num(x.difference, 2),
            },
          ]}
        />
      ) : (
        <p>{t.restricted}</p>
      )}
    </Panel>
  );
}
