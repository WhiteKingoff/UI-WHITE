/**
 * A number field you can type into freely: nothing jumps while you type
 * (clearing it and typing 200 gives 200, not 1200). A value inside the range
 * applies at once; anything else is put in range when you leave the field or press Enter.
 */
import { useState } from "react";
import { Input } from "@/components/ui/input";

type Props = Omit<React.ComponentProps<"input">, "value" | "onChange" | "min" | "max"> & {
  value: number;
  min: number;
  max: number;
  /** Whole numbers only (default). */
  integer?: boolean;
  /** The plain input instead of the styled one, for dense toolbars. */
  bare?: boolean;
  onCommit(value: number): void;
};

export function NumberField({ value, min, max, integer = true, bare = false, onCommit, onBlur, onKeyDown, type = "number", ...rest }: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const parse = (raw: string) => (raw.trim() === "" ? Number.NaN : Number(raw.replace(",", ".")));
  const fit = (n: number) => Math.min(max, Math.max(min, integer ? Math.round(n) : n));
  const finish = () => {
    if (draft === null) return;
    const n = parse(draft);
    const next = Number.isFinite(n) ? fit(n) : value;
    if (next !== value) onCommit(next);
    setDraft(null);
  };
  const props = {
    ...rest,
    type,
    min,
    max,
    value: draft ?? String(value),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      const raw = e.target.value;
      setDraft(raw);
      const n = parse(raw);
      if (Number.isFinite(n) && n >= min && n <= max && (!integer || Number.isInteger(n)) && n !== value) onCommit(n);
    },
    onBlur: (e: React.FocusEvent<HTMLInputElement>) => {
      finish();
      onBlur?.(e);
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter") finish();
      else if (e.key === "Escape") setDraft(null);
      onKeyDown?.(e);
    },
  };
  return bare ? <input {...props} /> : <Input {...props} />;
}
