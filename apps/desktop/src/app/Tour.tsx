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
type Side = "bottom" | "right" | "top" | "left" | "center";
interface Step {
  /** The step's text: `tour.<id>.title` and `tour.<id>.text`. */
  id: string;
  /** `data-tour` of the part to light up; none for a closing card in the middle. */
  target?: string;
  side?: Side;
}

const PIXEL: Step[] = [
  { id: "tools", target: "tools", side: "right" },
  { id: "sprites", target: "sprites", side: "right" },
  { id: "timeline", target: "timeline", side: "top" },
  { id: "colors", target: "colors", side: "left" },
];

/**
 * The first-run tour of the whole workspace, then one short tour per section,
 * shown the first time that section has something to show.
 */
export const TOURS: Record<string, Step[]> = {
  workspace: [
    { id: "modes", target: "modes", side: "bottom" },
    ...PIXEL,
    { id: "presets", target: "presets", side: "bottom" },
    { id: "deploy", target: "deploy", side: "bottom" },
    { id: "search", target: "search", side: "bottom" },
    { id: "done" },
  ],
  pixel: PIXEL,
  menus: [
    { id: "menuTabs", target: "menuTabs", side: "bottom" },
    { id: "menuList", target: "list", side: "right" },
    { id: "menuSlots", target: "stage", side: "center" },
    { id: "menuInspector", target: "inspector", side: "left" },
    { id: "menuActions", target: "flow", side: "top" },
    { id: "menuPlay", target: "play", side: "bottom" },
    { id: "menuExport", target: "export", side: "bottom" },
  ],
  flows: [
    { id: "flowSlots", target: "stage", side: "center" },
    { id: "flowPanel", target: "flow", side: "top" },
    { id: "flowPlay", target: "play", side: "bottom" },
  ],
  hud: [
    { id: "hudAdd", target: "add", side: "bottom" },
    { id: "hudStage", target: "stage", side: "center" },
    { id: "hudList", target: "list", side: "right" },
    { id: "hudInspector", target: "inspector", side: "left" },
    { id: "hudExport", target: "export", side: "bottom" },
  ],
  dialogs: [
    { id: "dialogParts", target: "list", side: "right" },
    { id: "dialogStage", target: "stage", side: "center" },
    { id: "dialogInspector", target: "inspector", side: "left" },
    { id: "dialogPlay", target: "play", side: "bottom" },
    { id: "dialogExport", target: "export", side: "bottom" },
  ],
  holograms: [
    { id: "holoLines", target: "list", side: "right" },
    { id: "holoPages", target: "pages", side: "bottom" },
    { id: "holoInspector", target: "inspector", side: "left" },
    { id: "holoPlay", target: "play", side: "bottom" },
    { id: "holoExport", target: "export", side: "bottom" },
  ],
  plugins: [
    { id: "pluginsList", target: "list", side: "right" },
    { id: "pluginsForm", target: "play", side: "bottom" },
    { id: "pluginsExport", target: "export", side: "bottom" },
  ],
};

/** Which section tour belongs to an editor mode. */
export const MODE_TOUR: Record<string, string> = {
  textures: "pixel",
  icons: "pixel",
  menus: "menus",
  flows: "flows",
  hud: "hud",
  dialogs: "dialogs",
  holograms: "holograms",
  plugins: "plugins",
};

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
  if (side === "center") {
    return {
      left: Math.max(8, Math.min(rect.left + rect.width / 2 - CARD_W / 2, vw - CARD_W - 8)),
      top: Math.max(8, Math.min(rect.top + 24, vh - cardH - 8)),
    };
  }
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
  const tour = useApp((s) => s.tourOpen);
  const open = tour !== null;
  const finish = useApp((s) => s.finishTour);
  const [steps, setSteps] = useState<Step[]>([]);
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [cardH, setCardH] = useState(160);
  const card = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);

  // The steps whose part is on screen now.
  useEffect(() => {
    if (!tour) return;
    setSteps((TOURS[tour] ?? []).filter((s) => !s.target || find(s)));
    setIndex(0);
  }, [tour]);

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
          {steps.length > 1 && (
            <span className="font-mono text-[11px] text-muted-foreground">
              {index + 1} / {steps.length}
            </span>
          )}
        </div>
        <p id="tour-text" className="text-sm leading-relaxed text-muted-foreground">
          {t(`tour.${step.id}.text`)}
        </p>
        <div className="mt-3 flex items-center gap-2">
          {!last && steps.length > 1 && (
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
            {!last ? t("tour.next") : tour === "workspace" ? t("tour.finish") : t("tour.gotIt")}
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * Starts a tour the first time it can show something: the workspace tour when
 * a project is first open, then each section's tour the first time that
 * section has at least two of its parts on screen (so an empty section waits
 * until its first menu, HUD… exists). Never over a dialog or another tour.
 */
export function useAutoTour(mode: string) {
  const seen = useApp((s) => s.seenTours);
  const tour = seen.includes("workspace") ? MODE_TOUR[mode] : "workspace";
  const pending = tour !== undefined && !seen.includes(tour);
  useEffect(() => {
    if (!pending) return;
    const steps = TOURS[tour] ?? [];
    const timer = window.setInterval(() => {
      if (overlayOpen() || useApp.getState().tourOpen !== null) return;
      const present = steps.filter((s) => s.target && find(s)).length;
      if (present < Math.min(2, steps.length)) return;
      window.clearInterval(timer);
      useApp.getState().startTour(tour);
    }, 800);
    return () => window.clearInterval(timer);
  }, [tour, pending]);
}
