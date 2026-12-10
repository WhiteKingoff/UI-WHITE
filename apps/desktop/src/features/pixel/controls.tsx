/** Small shared controls for the editor panels. */
import { useRef } from "react";
import { cn } from "@/lib/utils";

/** Square icon button with a pressed state; `title` doubles as tooltip and label. */
export function IconButton({
  active,
  className,
  title,
  ...props
}: React.ComponentProps<"button"> & { active?: boolean; title: string }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      className={cn(
        "grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground outline-none transition-colors",
        "hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
        "disabled:pointer-events-none disabled:opacity-35 [&_svg]:size-4",
        active && "bg-primary/20 text-foreground ring-1 ring-primary/60 hover:bg-primary/25",
        className,
      )}
      {...props}
    />
  );
}

/**
 * Horizontal slider with any CSS background as its track (hue ramp, alpha ramp, plain).
 * Drag anywhere; arrow keys step by `step`.
 */
export function Track({
  value,
  min = 0,
  max,
  step = 1,
  onChange,
  background,
  label,
  className,
}: {
  value: number;
  min?: number;
  max: number;
  step?: number;
  onChange(value: number): void;
  background?: string;
  label: string;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const clamp = (v: number) => Math.max(min, Math.min(max, Math.round(v / step) * step));
  const fromPointer = (e: React.PointerEvent) => {
    const rect = ref.current!.getBoundingClientRect();
    onChange(clamp(min + ((e.clientX - rect.left) / rect.width) * (max - min)));
  };
  return (
    <div
      ref={ref}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      className={cn(
        "relative h-3 cursor-ew-resize touch-none rounded-full ring-1 ring-foreground/15 outline-none focus-visible:ring-2 focus-visible:ring-ring",
        !background && "bg-muted",
        className,
      )}
      style={background ? { background } : undefined}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        fromPointer(e);
      }}
      onPointerMove={(e) => e.buttons === 1 && fromPointer(e)}
      onKeyDown={(e) => {
        // Handled here: the arrows must not also nudge the layer or scroll the panel.
        if (e.key === "ArrowLeft" || e.key === "ArrowDown") onChange(clamp(value - step));
        else if (e.key === "ArrowRight" || e.key === "ArrowUp") onChange(clamp(value + step));
        else return;
        e.preventDefault();
      }}
    >
      <span
        className="pointer-events-none absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-transparent shadow-[0_0_0_1px_rgb(0_0_0/0.5)]"
        style={{ left: `${((value - min) / (max - min)) * 100}%` }}
      />
    </div>
  );
}

export function PanelTitle({ children, actions }: { children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="flex h-8 shrink-0 items-center justify-between border-b pr-1 pl-3">
      <h3 className="text-[11px] font-medium tracking-wider text-muted-foreground uppercase">{children}</h3>
      <div className="flex items-center">{actions}</div>
    </div>
  );
}
