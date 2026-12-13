"use client";

import { Copy, Trash2, X } from "lucide-react";
import { useState } from "react";
import { getEstimatesCopy, usePartnerLocale } from "../../partner-locale";

const inputClass = "h-11 min-w-0 rounded-md border border-zinc-300 bg-white px-2 text-sm focus-visible:outline-emerald-700 sm:h-9";
const buttonClass = "inline-flex min-h-11 items-center justify-center gap-1 rounded-md border border-zinc-300 bg-white px-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 focus-visible:outline-emerald-700 disabled:opacity-45 sm:min-h-9";

export function EstimateBulkToolbar({ selectedCount, lineCount, sections, dirty, disabled, showConfidentialControls = true, onMarkup, onDiscount, onMove, onQuantity, onResetPrice, onCopy, onRemove, onClear }: {
  lineCount: number;
  onCopy: () => void;
  selectedCount: number;
  sections: Array<{ id: string; name: string }>;
  dirty: boolean;
  disabled: boolean;
  showConfidentialControls?: boolean;
  onMarkup: (value: number) => void;
  onDiscount: (value: number) => void;
  onMove: (sectionId: string) => void;
  onQuantity: (value: number) => void;
  onResetPrice: () => void;
  onRemove: () => void;
  onClear: () => void;
}) {
  const copy = getEstimatesCopy(usePartnerLocale());
  const [operation, setOperation] = useState("quantity");
  if (!selectedCount) return null;
  const canCopy = selectedCount <= 100 && lineCount + selectedCount <= 500;
  const selectedOperation = (operation === "move" && !sections.length)
    || (!showConfidentialControls && (operation === "markup" || operation === "reset"))
    ? "quantity" : operation;

  return <section aria-label={copy.selectedActions} className="flex flex-wrap items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 p-2">
    <strong className="text-xs text-emerald-900">{copy.selectedCount} · {selectedCount}</strong>
    <button className={buttonClass} type="button" disabled={disabled || dirty || !canCopy} onClick={onCopy} title={dirty ? copy.saveOrUndoFirst : undefined}>
      <Copy className="size-4" />{copy.copyRows}
    </button>
    <button className={`${buttonClass} text-red-700`} type="button" disabled={disabled || dirty || selectedCount > 100} onClick={() => {
      if (window.confirm(copy.confirmDeleteRows)) onRemove();
    }} title={dirty ? copy.saveOrUndoFirst : undefined}><Trash2 className="size-4" />{copy.remove}</button>
    <button className={buttonClass} aria-label={copy.clearSelection} title={copy.clearSelection} onClick={onClear} disabled={disabled} type="button"><X className="size-4" /></button>
    <form className="flex min-w-0 flex-1 basis-72 flex-wrap items-center gap-1" onSubmit={(event) => {
      event.preventDefault();
      const value = new FormData(event.currentTarget).get("value");
      switch (selectedOperation) {
        case "quantity": return onQuantity(Number(value));
        case "markup": return onMarkup(Number(value));
        case "discount": return onDiscount(Number(value));
        case "move": return onMove(String(value));
        case "reset": return onResetPrice();
      }
    }}>
      <select aria-label={copy.selectedActions} className={`${inputClass} flex-1`} disabled={disabled} onChange={(event) => setOperation(event.target.value)} value={selectedOperation}>
        <option value="quantity">{copy.quantity}</option>
        {showConfidentialControls && <option value="markup">{copy.markup}</option>}
        <option value="discount">{copy.lineDiscount}</option>
        {sections.length > 0 && <option value="move">{copy.move}</option>}
        {showConfidentialControls && <option value="reset">{copy.useEstimateCost}</option>}
      </select>
      {selectedOperation === "move" ? (
        <select aria-label={copy.selectedSection} className={`${inputClass} flex-1`} disabled={disabled} name="value" required>
          {sections.map((section) => <option key={section.id} value={section.id}>{section.name}</option>)}
        </select>
      ) : selectedOperation !== "reset" ? (
        <input aria-label={selectedOperation === "quantity" ? copy.selectedQuantity : selectedOperation === "markup" ? copy.selectedMarkup : copy.selectedDiscount}
          className={`${inputClass} w-20`} disabled={disabled} key={selectedOperation} name="value" required type="number"
          min={selectedOperation === "quantity" ? "0.001" : "0"}
          max={selectedOperation === "quantity" ? "999999" : selectedOperation === "discount" ? "99.9999" : undefined}
          step={selectedOperation === "quantity" ? "0.001" : selectedOperation === "discount" ? "0.0001" : "0.01"} />
      ) : null}
      <button className={buttonClass} disabled={disabled} type="submit">{copy.apply}</button>
    </form>
    {!canCopy && <p className="text-xs text-amber-900">{copy.copyLimit}</p>}
  </section>;
}
