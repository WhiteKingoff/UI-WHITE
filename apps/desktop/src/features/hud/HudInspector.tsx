import { Copy, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ConditionList } from "@/features/menu/Inspector";
import { newCondition } from "@/features/menu/model";
import { cn } from "@/lib/utils";
import { ALIGNS, ANCHORS, BAR_SOURCES, type HudElement, isLonePlaceholder, isValidElementId, SIDES, type SpriteKind, type SpriteRef } from "./model";

const selectClass = "h-8 w-full rounded-md border bg-background px-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the control is passed as children
    <label className="grid gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
      {hint && <span className="text-[11px] leading-snug text-muted-foreground/80">{hint}</span>}
    </label>
  );
}

/** A number field that keeps what is typed until it is a number. */
function NumberField({ label, value, step = 1, min, max, onChange }: { label: string; value: number; step?: number; min?: number; max?: number; onChange(n: number): void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <Field label={label}>
      <Input
        type="number"
        className="h-8"
        value={text}
        step={step}
        min={min}
        max={max}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value.trim() !== "" && Number.isFinite(n)) onChange(Math.min(max ?? n, Math.max(min ?? n, n)));
        }}
      />
    </Field>
  );
}

const refValue = (r: SpriteRef | null) => (r ? `${r.kind}:${r.name}` : "");
const parseRef = (v: string): SpriteRef | null => {
  if (!v) return null;
  const at = v.indexOf(":");
  return { kind: v.slice(0, at) as SpriteKind, name: v.slice(at + 1) };
};

function SpriteSelect({ value, sprites, optional, onChange }: { value: SpriteRef | null; sprites: { texture: string[]; icon: string[] }; optional?: boolean; onChange(r: SpriteRef | null): void }) {
  const { t } = useTranslation();
  const missing = value && !sprites[value.kind].includes(value.name);
  return (
    <select className={selectClass} value={refValue(value)} onChange={(e) => onChange(parseRef(e.target.value))}>
      <option value="">{optional ? t("hud.none") : t("hud.pickSprite")}</option>
      {missing && <option value={refValue(value)}>{t("hud.missing", { name: value.name })}</option>}
      {(["texture", "icon"] as const).map((kind) =>
        sprites[kind].length > 0 ? (
          <optgroup key={kind} label={t(`library.kinds.${kind}`)}>
            {sprites[kind].map((name) => (
              <option key={name} value={`${kind}:${name}`}>
                {name}
              </option>
            ))}
          </optgroup>
        ) : null,
      )}
    </select>
  );
}

export function HudInspector({
  element,
  taken,
  sprites,
  gui,
  onChange,
  onRename,
  onDuplicate,
  onDelete,
}: {
  element: HudElement;
  /** Ids of the other elements. */
  taken: string[];
  sprites: { texture: string[]; icon: string[] };
  /** The screen in GUI pixels, so a new anchor keeps the element where it is on it. */
  gui: { w: number; h: number };
  onChange(patch: Partial<HudElement>): void;
  onRename(id: string): void;
  onDuplicate(): void;
  onDelete(): void;
}) {
  const { t } = useTranslation();
  const e = element;
  const [name, setName] = useState(e.id);
  useEffect(() => setName(e.id), [e.id]);
  const nameProblem = !isValidElementId(name) ? t("hud.badId") : taken.includes(name) ? t("pixel.nameTaken") : null;

  const anchor = (x: number, y: number) =>
    onChange({
      anchorX: x,
      anchorY: y,
      // Same spot on this screen; on other screens it now follows the new anchor.
      x: Math.round(e.x + ((e.anchorX - x) / 100) * gui.w),
      y: Math.round(e.y + ((e.anchorY - y) / 100) * gui.h),
    });

  return (
    <div className="grid gap-4 p-3">
      <div className="flex items-center gap-1">
        <span className="flex-1 text-xs font-medium text-muted-foreground uppercase">{t(`hud.kinds.${e.kind}`)}</span>
        <Button size="icon" variant="ghost" className="size-7" title={t("hud.duplicate")} onClick={onDuplicate}>
          <Copy />
        </Button>
        <Button size="icon" variant="ghost" className="size-7" title={t("hud.remove")} onClick={onDelete}>
          <Trash2 />
        </Button>
      </div>

      <Field label={t("hud.id")} hint={nameProblem ?? t("hud.idHint")}>
        <Input
          className={cn("h-8 font-mono", nameProblem && "border-destructive")}
          value={name}
          maxLength={48}
          onChange={(ev) => setName(ev.target.value)}
          onBlur={() => (nameProblem ? setName(e.id) : name !== e.id && onRename(name))}
          onKeyDown={(ev) => ev.key === "Enter" && (ev.target as HTMLInputElement).blur()}
        />
      </Field>

      {e.kind === "text" && (
        <>
          <Field label={t("hud.text")} hint={t("hud.textHint")}>
            <Textarea rows={2} className="min-h-0 font-mono text-xs" value={e.text} onChange={(ev) => onChange({ text: ev.target.value.replace(/\n/g, " ") })} />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label={t("hud.align")}>
              <select className={selectClass} value={e.align} onChange={(ev) => onChange({ align: ev.target.value as HudElement["align"] })}>
                {ALIGNS.map((a) => (
                  <option key={a} value={a}>
                    {t(`hud.aligns.${a}`)}
                  </option>
                ))}
              </select>
            </Field>
            <label className="flex items-end gap-2 pb-1.5 text-sm">
              <input type="checkbox" checked={e.outline} onChange={(ev) => onChange({ outline: ev.target.checked })} />
              {t("hud.outline")}
            </label>
          </div>
        </>
      )}

      {e.kind === "image" && (
        <Field label={t("hud.sprite")} hint={t("hud.spriteHint")}>
          <SpriteSelect value={e.sprite} sprites={sprites} onChange={(sprite) => onChange({ sprite })} />
        </Field>
      )}

      {e.kind === "head" && (
        <Field label={t("hud.skin")} hint={e.skin.trim() && !isLonePlaceholder(e.skin) ? t("hud.skinBad") : t("hud.skinHint")}>
          <Input
            className={cn("h-8 font-mono text-xs", e.skin.trim() && !isLonePlaceholder(e.skin) && "border-destructive")}
            value={e.skin}
            placeholder={t("hud.skinOwn")}
            onChange={(ev) => onChange({ skin: ev.target.value })}
          />
        </Field>
      )}

      {e.kind === "compass" && (
        <>
          <p className="text-xs leading-snug text-muted-foreground">{t("hud.compassHint")}</p>
          <div className="grid grid-cols-2 gap-2">
            <NumberField label={t("hud.compassLength")} value={e.length} min={2} max={64} onChange={(length) => onChange({ length: Math.round(length) })} />
            <NumberField label={t("hud.compassSpace")} value={e.space} min={-16} max={64} onChange={(space) => onChange({ space: Math.round(space) })} />
          </div>
        </>
      )}

      {e.kind === "bar" && (
        <>
          <Field label={t("hud.barFull")}>
            <SpriteSelect value={e.sprite} sprites={sprites} onChange={(sprite) => onChange({ sprite })} />
          </Field>
          <Field label={t("hud.barEmpty")}>
            <SpriteSelect value={e.background} sprites={sprites} optional onChange={(background) => onChange({ background })} />
          </Field>
          <Field label={t("hud.source")}>
            <select className={selectClass} value={e.source} onChange={(ev) => onChange({ source: ev.target.value as HudElement["source"] })}>
              {BAR_SOURCES.map((s) => (
                <option key={s} value={s}>
                  {t(`hud.sources.${s}`)}
                </option>
              ))}
            </select>
          </Field>
          {e.source === "placeholder" && (
            <div className="grid grid-cols-2 gap-2">
              <Field label={t("hud.value")}>
                <Input className="h-8 font-mono text-xs" value={e.value} placeholder="%mmocore_mana%" onChange={(ev) => onChange({ value: ev.target.value })} />
              </Field>
              <Field label={t("hud.max")}>
                <Input className="h-8 font-mono text-xs" value={e.max} placeholder="%mmocore_max_mana%" onChange={(ev) => onChange({ max: ev.target.value })} />
              </Field>
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            <Field label={t("hud.from")}>
              <select className={selectClass} value={e.from} onChange={(ev) => onChange({ from: ev.target.value as HudElement["from"] })}>
                {SIDES.map((s) => (
                  <option key={s} value={s}>
                    {t(`hud.sides.${s}`)}
                  </option>
                ))}
              </select>
            </Field>
            <NumberField label={t("hud.segments")} value={e.segments} min={1} max={200} onChange={(segments) => onChange({ segments: Math.round(segments) })} />
          </div>
        </>
      )}

      <div className="grid gap-2">
        <span className="text-xs text-muted-foreground">{t("hud.anchor")}</span>
        <div className="flex items-start gap-3">
          <div className="grid shrink-0 grid-cols-3 gap-1 rounded-md border p-1" role="group" aria-label={t("hud.anchor")}>
            {ANCHORS.map((a) => {
              const on = e.anchorX === a.x && e.anchorY === a.y;
              return (
                <button
                  key={`${a.x}-${a.y}`}
                  type="button"
                  aria-pressed={on}
                  title={`${a.x}%, ${a.y}%`}
                  className={cn("size-5 rounded-sm border outline-none focus-visible:ring-2 focus-visible:ring-ring", on ? "border-orange-400 bg-orange-400" : "hover:bg-muted")}
                  onClick={() => anchor(a.x, a.y)}
                />
              );
            })}
          </div>
          <p className="text-[11px] leading-snug text-muted-foreground">{t("hud.anchorHint")}</p>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <NumberField label={t("hud.anchorX")} value={e.anchorX} min={0} max={100} step={0.5} onChange={(x) => anchor(x, e.anchorY)} />
          <NumberField label={t("hud.anchorY")} value={e.anchorY} min={0} max={100} step={0.5} onChange={(y) => anchor(e.anchorX, y)} />
          <NumberField label={t("hud.x")} value={e.x} min={-2000} max={2000} onChange={(x) => onChange({ x: Math.round(x) })} />
          <NumberField label={t("hud.y")} value={e.y} min={-2000} max={2000} onChange={(y) => onChange({ y: Math.round(y) })} />
          <NumberField label={t("hud.layer")} value={e.layer} min={-50} max={50} onChange={(layer) => onChange({ layer: Math.round(layer) })} />
          {e.kind === "head" ? (
            <NumberField label={t("hud.headPixel")} value={e.scale} min={1} max={16} onChange={(scale) => onChange({ scale: Math.round(scale) })} />
          ) : (
            <NumberField label={t("hud.scale")} value={e.scale} min={0.25} max={8} step={0.25} onChange={(scale) => onChange({ scale })} />
          )}
        </div>
      </div>

      <div className="grid gap-2">
        <div className="flex items-center">
          <span className="flex-1 text-xs text-muted-foreground">{t("hud.conditions")}</span>
          <Button size="sm" variant="ghost" className="h-7" onClick={() => onChange({ conditions: [...e.conditions, newCondition()] })}>
            <Plus data-icon="inline-start" />
            {t("hud.addCondition")}
          </Button>
        </div>
        {e.conditions.length > 0 ? (
          <ConditionList conditions={e.conditions} onChange={(conditions) => onChange({ conditions })} />
        ) : (
          <p className="text-[11px] text-muted-foreground">{t("hud.alwaysShown")}</p>
        )}
      </div>
    </div>
  );
}
