/** Small labelled form controls shared by the inspectors. */
import { useEffect, useState } from "react";
import { Input as UiInput } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

export const selectClass = "h-8 w-full rounded-md border bg-background px-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function Field({ label, hint, warn, children }: { label: string; hint?: string; warn?: boolean; children: React.ReactNode }) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the control is passed as children
    <label className="grid gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
      {hint && <span className={cn("text-[11px] leading-snug", warn ? "text-destructive" : "text-muted-foreground/80")}>{hint}</span>}
    </label>
  );
}

export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange(v: boolean): void }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

/** A number field that keeps what is typed until it is a number. */
export function Num({ label, value, min, max, step = 1, onChange }: { label: string; value: number; min?: number; max?: number; step?: number; onChange(n: number): void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <Field label={label}>
      <UiInput
        type="number"
        className="h-8"
        value={text}
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value.trim() !== "" && Number.isFinite(n)) onChange(Math.min(max ?? n, Math.max(min ?? n, n)));
        }}
      />
    </Field>
  );
}

export const Text = ({ label, hint, value, rows = 1, onChange }: { label: string; hint?: string; value: string; rows?: number; onChange(v: string): void }) => (
  <Field label={label} hint={hint}>
    {rows > 1 ? (
      <Textarea rows={rows} className="min-h-0 font-mono text-xs" value={value} onChange={(e) => onChange(e.target.value)} />
    ) : (
      <UiInput className="h-8 font-mono text-xs" value={value} onChange={(e) => onChange(e.target.value)} />
    )}
  </Field>
);

