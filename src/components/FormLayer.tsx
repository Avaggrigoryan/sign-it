"use client";

import type { FormValue } from "@/lib/types";

/** A form-field widget on the current page, positioned as a fraction of the page. */
export type FormWidget = {
  id: string;
  fieldName: string;
  kind: "text" | "checkbox" | "radio" | "select";
  /** For radio buttons: the value this button stands for */
  buttonValue?: string;
  options?: { exportValue: string; displayValue: string }[];
  multiLine?: boolean;
  readOnly?: boolean;
  maxLen?: number;
  /** Value stored in the PDF before any edits */
  initial: FormValue;
  xPct: number;
  yPct: number;
  widthPct: number;
  heightPct: number;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Annotation = any;

/**
 * Converts pdf.js widget annotations into positioned editable widgets.
 * `toViewport` maps a PDF rect to viewport pixels ([x1, y1, x2, y2]).
 */
export function widgetsFromAnnotations(
  annotations: Annotation[],
  toViewport: (rect: number[]) => number[],
  viewportSize: { width: number; height: number },
): FormWidget[] {
  const out: FormWidget[] = [];
  for (const a of annotations) {
    if (a.subtype !== "Widget" || !a.fieldName || a.hidden) continue;
    let kind: FormWidget["kind"];
    let initial: FormValue;
    if (a.fieldType === "Tx") {
      kind = "text";
      initial = typeof a.fieldValue === "string" ? a.fieldValue : "";
    } else if (a.fieldType === "Btn" && a.checkBox) {
      kind = "checkbox";
      initial = a.fieldValue != null && a.fieldValue !== "Off" && a.fieldValue !== "";
    } else if (a.fieldType === "Btn" && a.radioButton) {
      kind = "radio";
      initial = typeof a.fieldValue === "string" ? a.fieldValue : "";
    } else if (a.fieldType === "Ch") {
      kind = "select";
      const v = Array.isArray(a.fieldValue) ? a.fieldValue[0] : a.fieldValue;
      initial = typeof v === "string" ? v : "";
    } else {
      continue; // push buttons, signature fields, …
    }
    const [x1, y1, x2, y2] = toViewport(a.rect);
    const left = Math.min(x1, x2), top = Math.min(y1, y2);
    out.push({
      id: a.id,
      fieldName: a.fieldName,
      kind,
      buttonValue: a.buttonValue,
      options: a.options,
      multiLine: a.multiLine,
      readOnly: a.readOnly,
      maxLen: a.maxLen || undefined,
      initial,
      xPct: left / viewportSize.width,
      yPct: top / viewportSize.height,
      widthPct: Math.abs(x2 - x1) / viewportSize.width,
      heightPct: Math.abs(y2 - y1) / viewportSize.height,
    });
  }
  return out;
}

interface Props {
  widgets: FormWidget[];
  values: Record<string, FormValue>;
  pageHeightPx: number;
  onChange: (fieldName: string, value: FormValue) => void;
  /** Let clicks pass through to the page (e.g. while placing tick marks) */
  passThrough?: boolean;
}

const fieldClass =
  "absolute m-0 border border-blue-300/70 bg-blue-50/60 hover:bg-blue-50/90 focus:bg-white focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-300/60 rounded-[2px] text-slate-900 disabled:opacity-60";

export default function FormLayer({ widgets, values, pageHeightPx, onChange, passThrough = false }: Props) {
  return (
    <>
      {widgets.map(w => {
        const value = values[w.fieldName] ?? w.initial;
        const heightPx = w.heightPct * pageHeightPx;
        const style: React.CSSProperties = {
          left: `${w.xPct * 100}%`,
          top: `${w.yPct * 100}%`,
          width: `${w.widthPct * 100}%`,
          height: `${w.heightPct * 100}%`,
          zIndex: 5,
          fontFamily: "SignItText, sans-serif",
          pointerEvents: passThrough ? "none" : undefined,
        };
        const stop = (e: React.PointerEvent) => e.stopPropagation();
        const label = `Form field ${w.fieldName}`;

        if (w.kind === "checkbox" || w.kind === "radio") {
          const checked = w.kind === "checkbox" ? value === true : value === w.buttonValue;
          return (
            <input
              key={w.id}
              type={w.kind}
              aria-label={w.kind === "radio" ? `${label}: ${w.buttonValue}` : label}
              name={w.kind === "radio" ? `form-${w.fieldName}` : undefined}
              checked={checked}
              disabled={w.readOnly}
              onPointerDown={stop}
              onChange={e => onChange(w.fieldName, w.kind === "checkbox" ? e.target.checked : (w.buttonValue ?? ""))}
              onClick={e => {
                // Clicking the chosen radio button again clears the group.
                if (w.kind === "radio" && checked) { e.preventDefault(); onChange(w.fieldName, ""); }
              }}
              className="absolute m-0 accent-blue-600 cursor-pointer"
              style={style}
            />
          );
        }
        if (w.kind === "select") {
          return (
            <select
              key={w.id}
              aria-label={label}
              value={typeof value === "string" ? value : ""}
              disabled={w.readOnly}
              onPointerDown={stop}
              onChange={e => onChange(w.fieldName, e.target.value)}
              className={`${fieldClass} px-1`}
              style={{ ...style, fontSize: `${Math.max(9, Math.min(heightPx * 0.6, 20))}px` }}
            >
              <option value="">—</option>
              {(w.options ?? []).map(o => (
                <option key={o.exportValue} value={o.exportValue}>{o.displayValue}</option>
              ))}
            </select>
          );
        }
        const common = {
          "aria-label": label,
          value: typeof value === "string" ? value : "",
          disabled: w.readOnly,
          maxLength: w.maxLen,
          spellCheck: false,
          onPointerDown: stop,
          className: `${fieldClass} px-1`,
        };
        return w.multiLine ? (
          <textarea
            key={w.id}
            {...common}
            onChange={e => onChange(w.fieldName, e.target.value)}
            className={`${common.className} resize-none py-0.5`}
            style={{ ...style, fontSize: `${Math.max(9, Math.min(pageHeightPx * 0.014, 18))}px`, lineHeight: 1.2 }}
          />
        ) : (
          <input
            key={w.id}
            type="text"
            {...common}
            onChange={e => onChange(w.fieldName, e.target.value)}
            style={{ ...style, fontSize: `${Math.max(9, Math.min(heightPx * 0.62, 22))}px` }}
          />
        );
      })}
    </>
  );
}
