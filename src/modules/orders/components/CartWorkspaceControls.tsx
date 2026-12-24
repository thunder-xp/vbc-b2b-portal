"use client";

import { Archive, ArrowRightLeft, Pencil, Plus, ShoppingCart } from "lucide-react";
import { useState } from "react";
import {
  archiveProjectCartAction, createProjectCartAction, renameProjectCartAction,
  selectProjectCartAction, transferCartItemAction,
} from "../actions/cart.actions";
import { useCartCheckoutCoordinator } from "./CartCheckoutCoordinator";
import { useCartWorkspace } from "./CartWorkspaceProvider";

const control = "inline-flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-md border border-zinc-300 bg-white px-3 text-sm font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-50";
const primary = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md bg-emerald-700 px-3 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50";
const select = "h-11 min-w-0 max-w-full truncate rounded-md border border-zinc-300 bg-white px-2 text-sm font-medium text-zinc-800 disabled:opacity-60";

export function CartSelector({ manage = false }: { manage?: boolean }) {
  const { active, name, workspace, copy, busy, change, countsPending } = useCartWorkspace();
  if (!workspace) return null;
  if (workspace.carts.length < 2) {
    return manage ? <span className="flex min-h-11 items-center gap-2 font-semibold"><ShoppingCart aria-hidden className="size-4" />{name}{!countsPending && active && ` · ${active.positionCount} ${copy.positions}`}</span> : null;
  }
  return <select aria-label={manage ? copy.choose : copy.active} className={`${select} ${manage ? "w-full" : "w-32 xl:w-40"}`}
    data-cart-selector={manage ? "manage" : "header"} disabled={busy} title={name} value={workspace.activeCartId ?? ""}
    onChange={(event) => {
      const id = event.target.value;
      if (id !== active?.id) void change(() => selectProjectCartAction(id));
    }}>
    {workspace.carts.map((cart) => <option key={cart.id} value={cart.id}>
      {cart.name ?? copy.main}{manage && !countsPending ? ` · ${cart.positionCount} ${copy.positions}` : ""}
    </option>)}
  </select>;
}

export function CartDestination() {
  const { name, copy, workspace } = useCartWorkspace();
  if (!workspace || workspace.carts.length < 2) return null;
  return <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-xs font-medium text-emerald-800" data-cart-destination>
    <ShoppingCart aria-hidden className="size-3.5 shrink-0" />
    <span className="truncate" title={name}>{copy.active} · {name}</span>
  </span>;
}

export function CartManager({ selectOnly = false }: { selectOnly?: boolean }) {
  const { workspace, active, name, change, busy, copy } = useCartWorkspace();
  const [mode, setMode] = useState<"create" | "rename" | "archive" | null>(null);
  const [draft, setDraft] = useState("");
  if (!workspace) return null;
  const editable = active && !active.isDefault && !active.submitting;
  const submit = async () => {
    if (mode === "archive" && editable) {
      if (await change(() => archiveProjectCartAction(active.id, active.positionCount > 0))) setMode(null);
    } else if (mode === "create" && draft.trim()) {
      if (await change(() => createProjectCartAction(draft.trim()))) setMode(null);
    } else if (mode === "rename" && editable && draft.trim()) {
      if (await change(() => renameProjectCartAction(active.id, draft.trim()))) setMode(null);
    }
  };
  return <section aria-label={copy.active} className="flex min-w-0 flex-wrap items-center gap-2" data-cart-management>
    {mode ? <form className="flex min-w-0 flex-1 flex-wrap items-center gap-2" onSubmit={(event) => {
      event.preventDefault();
      void submit();
    }}>
      {mode === "archive"
        ? <p className="min-w-0 basis-full break-words text-sm font-medium">{active?.positionCount ? copy.confirmArchive : copy.archive} <strong>{name} · {active?.positionCount} {copy.positions}</strong></p>
        : <input aria-label={copy.name} autoFocus className="h-11 min-w-0 flex-1 basis-full rounded-md border border-zinc-300 px-3 text-base sm:basis-52" disabled={busy} maxLength={80} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") setMode(null); }} placeholder={copy.name} required value={draft} />}
      <button className={mode === "archive" ? `${control} text-rose-800` : primary} disabled={busy || (mode !== "archive" && !draft.trim())} type="submit">{mode === "archive" ? copy.confirm : copy.save}</button>
      <button className={control} disabled={busy} onClick={() => setMode(null)} type="button">{copy.cancel}</button>
    </form> : <>
      <div className="min-w-0 basis-full sm:max-w-sm sm:flex-1"><CartSelector manage /></div>
      <button className={control} disabled={busy} onClick={() => { setDraft(""); setMode("create"); }} type="button">
        <Plus aria-hidden className="size-4" />{copy.create}
      </button>
      {editable && !selectOnly && <>
        <button aria-label={copy.rename} className={control} disabled={busy} onClick={() => { setDraft(name); setMode("rename"); }} title={copy.rename} type="button"><Pencil aria-hidden className="size-4" /></button>
        <button aria-label={copy.archive} className={control} disabled={busy} onClick={() => setMode("archive")} title={copy.archive} type="button"><Archive aria-hidden className="size-4" /></button>
      </>}
    </>}
  </section>;
}

export function CartTransfer({ itemId, disabled }: { itemId: string; disabled: boolean }) {
  const { workspace, active, busy, change, copy } = useCartWorkspace();
  const { trackMutation } = useCartCheckoutCoordinator();
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState("");
  const targets = workspace?.carts.filter((cart) => cart.id !== active?.id && !cart.submitting);
  if (!targets?.length) return null;
  const target = targets.find((cart) => cart.id === to) ?? targets[0];
  async function transfer(mode: "move" | "copy") {
    const confirmation = `${mode === "move" ? copy.moved : copy.copied} · ${target.name ?? copy.main}`;
    if (await trackMutation(change(() => transferCartItemAction(itemId, target.id, mode), confirmation))) setOpen(false);
  }
  return <>
    <button aria-expanded={open} aria-label={copy.transfer} className={control} disabled={busy || disabled}
      onClick={() => setOpen(!open)} title={copy.transfer} type="button"><ArrowRightLeft aria-hidden className="size-4" /></button>
    {open && <div className="flex w-full min-w-0 flex-wrap items-center gap-1.5" data-cart-transfer>
      <select aria-label={copy.destination} className={`${select} w-full`} disabled={busy || disabled} onChange={(event) => setTo(event.target.value)} value={target.id}>
        {targets.map((cart) => <option key={cart.id} value={cart.id}>{cart.name ?? copy.main}</option>)}
      </select>
      <button className={control} disabled={busy || disabled} onClick={() => void transfer("copy")} type="button">{copy.copy}</button>
      <button className={control} disabled={busy || disabled} onClick={() => void transfer("move")} type="button">{copy.move}</button>
    </div>}
  </>;
}
