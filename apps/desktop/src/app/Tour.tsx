import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { overlayOpen } from "@/lib/hotkeys";
import { useApp } from "./store";

/**
 * A short walk around the workspace for someone who opens the program for the
 * first time: each step lights up one part of the screen and says what it is
 * for. Parts that are not on screen (another editor, hidden panels) are skipped.
 */
type Side = "bottom" | "right" | "top" | "left";
interface Step {
  id: string;
  /** `data-tour` of the part to light up; none for a closing card in the middle. */
  target?: string;
  side?: Side;
}

const STEPS: Step[] = [
  { id: "modes", target: "modes", side: "bottom" },
  { id: "tools", target: "tools", side: "right" },
  { id: "sprites", target: "sprites", side: "right" },
  { id: "timeline", target: "timeline", side: "top" },
  { id: "colors", target: "colors", side: "left" },
  { id: "presets", target: "presets", side: "bottom" },
  { id: "deploy", target: "deploy", side: "bottom" },
  { id: "search", target: "search", side: "bottom" },
  { id: "done" },
];

const CARD_W = 320;
const GAP = 12;
const PAD = 4;

function find(step: Step): Element | null {
  if (!step.target) return null;
  const el = document.querySelector(`[data-tour="${step.target}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? el : null;
}

/** Where the card goes: beside the lit part, kept inside the window. */
function place(rect: DOMRect | null, side: Side, cardH: number): { left: number; top: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (!rect) return { left: (vw - CARD_W) / 2, top: (vh - cardH) / 2 };
  let left = 0;
  let top = 0;
  const fitsBelow = rect.bottom + GAP + cardH < vh;
  const s = side === "bottom" && !fitsBelow ? "top" : side;
  if (s === "bottom") {
    left = rect.left + rect.width / 2 - CARD_W / 2;
    top = rect.bottom + GAP + PAD;
  } else if (s === "top") {
    left = rect.left + rect.width / 2 - CARD_W / 2;
    top = rect.top - GAP - PAD - cardH;
  } else if (s === "right") {
    left = rect.right + GAP + PAD;
    top = rect.top + Math.min(rect.height, 200) / 2 - cardH / 2;
  } else {
    left = rect.left - GAP - PAD - CARD_W;
    top = rect.top + Math.min(rect.height, 200) / 2 - cardH / 2;
  }
  return {
    left: Math.max(8, Math.min(left, vw - CARD_W - 8)),
    top: Math.max(8, Math.min(top, vh - cardH - 8)),
  };
}

export function Tour() {
  const { t } = useTranslation();
  const open = useApp((s) => s.tourOpen);
  const finish = useApp((s) => s.finishTour);
  const [steps, setSteps] = useState<Step[]>([]);
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [cardH, setCardH] = useState(160);
  const card = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);

  // The steps whose part is on screen now.
  useEffect(() => {
    if (!open) return;
    setSteps(STEPS.filter((s) => !s.target || find(s)));
    setIndex(0);
  }, [open]);

  const step = steps[index];

  // Follow the lit part when the window or the layout changes.
  useEffect(() => {
    if (!open || !step) return;
    const measure = () => {
      const el = find(step);
      setRect(el ? el.getBoundingClientRect() : null);
    };
    measure();
    window.addEventListener("resize", measure);
    const timer = window.setInterval(measure, 500);
    return () => {
      window.removeEventListener("resize", measure);
      window.clearInterval(timer);
    };
  }, [open, step]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the card's height changes with the step
  useLayoutEffect(() => {
    if (card.current) setCardH(card.current.offsetHeight);
    next.current?.focus();
  }, [index, steps]);

  const last = index === steps.length - 1;
  const go = (to: number) => {
    if (to >= steps.length) finish();
    else setIndex(Math.max(0, to));
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") finish();
      else if (e.key === "ArrowRight") setIndex((i) => (i + 1 < steps.length ? i + 1 : i));
      else if (e.key === "ArrowLeft") setIndex((i) => Math.max(0, i - 1));
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, steps.length, finish]);

  if (!open || !step) return null;
  const pos = place(rect, step.side ?? "bottom", cardH);

  return (
    <div className="fixed inset-0 z-[100]" data-tour-overlay>
      {rect ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute rounded-lg ring-2 ring-primary transition-all duration-200"
          style={{
            left: rect.left - PAD,
            top: rect.top - PAD,
            width: rect.width + PAD * 2,
            height: rect.height + PAD * 2,
            boxShadow: "0 0 0 9999px rgb(0 0 0 / 0.6)",
          }}
        />
      ) : (
        <div aria-hidden="true" className="absolute inset-0 bg-black/60" />
      )}
      <div
        ref={card}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby="tour-text"
        className="absolute rounded-xl border bg-popover p-4 text-popover-foreground shadow-2xl transition-[left,top] duration-200"
        style={{ left: pos.left, top: pos.top, width: CARD_W }}
      >
        <div className="mb-1 flex items-baseline justify-between gap-2">
          <h2 id="tour-title" className="text-sm font-semibold">
            {t(`tour.${step.id}.title`)}
          </h2>
          <span className="font-mono text-[11px] text-muted-foreground">
            {index + 1} / {steps.length}
          </span>
        </div>
        <p id="tour-text" className="text-sm leading-relaxed text-muted-foreground">
          {t(`tour.${step.id}.text`)}
        </p>
        <div className="mt-3 flex items-center gap-2">
          {!last && (
            <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={finish}>
              {t("tour.skip")}
            </Button>
          )}
          <div className="flex-1" />
          {index > 0 && (
            <Button variant="outline" size="sm" onClick={() => go(index - 1)}>
              {t("tour.back")}
            </Button>
          )}
          <Button ref={next} size="sm" onClick={() => go(index + 1)}>
            {last ? t("tour.finish") : t("tour.next")}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Starts the tour once, the first time a project is open and nothing else is on screen. */
export function useFirstRunTour() {
  const done = useApp((s) => s.tourDone);
  useEffect(() => {
    if (done) return;
    const timer = window.setInterval(() => {
      if (overlayOpen() || useApp.getState().tourOpen) return;
      window.clearInterval(timer);
      useApp.getState().setTourOpen(true);
    }, 800);
    return () => window.clearInterval(timer);
  }, [done]);
}
