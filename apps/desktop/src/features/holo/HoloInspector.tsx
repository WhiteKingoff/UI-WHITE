import { ArrowDown, ArrowUp, Copy, Plus, Trash2, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Field, Num, selectClass, Text } from "@/components/form-fields";
import { Button as UiButton } from "@/components/ui/button";
import { Input as UiInput } from "@/components/ui/input";
import { ItemIcon } from "@/features/assets/ItemIcon";
import { ItemPicker } from "@/features/assets/ItemPicker";
import { ACTION_KINDS, type Action, CLICKS, type Hologram, LINE_HEIGHTS, LINE_KINDS, type Line, newAction, type Part, unknownPlaceholders } from "./model";

function move<T>(list: T[], from: number, to: number): T[] {
  const out = [...list];
  const [x] = out.splice(from, 1);
  out.splice(to, 0, x);
  return out;
}

function MaterialField({ label, value, onChange }: { label: string; value: string; onChange(v: string): void }) {
  const { t } = useTranslation();
  const [picking, setPicking] = useState(false);
  return (
    <div className="grid gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <div className="flex items-center gap-1.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-md border bg-muted/40">
          <ItemIcon material={value} size={20} />
        </span>
        <UiInput className="h-8 font-mono text-xs" value={value} onChange={(e) => onChange(e.target.value)} />
        <UiButton size="sm" variant="outline" className="h-8" onClick={() => setPicking((p) => !p)}>
          {t("holo.pick")}
        </UiButton>
      </div>
      {picking && (
        <ItemPicker
          value={value}
          onPick={(m) => {
            onChange(m);
            setPicking(false);
          }}
        />
      )}
    </div>
  );
}

function ActionRow({ action, onChange, onDelete }: { action: Action; onChange(a: Action): void; onDelete(): void }) {
  const { t } = useTranslation();
  const needsValue = action.kind !== "nextPage" && action.kind !== "prevPage";
  return (
    <div className="grid gap-1 rounded-md border p-1.5">
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_auto] gap-1">
        <select className={selectClass} value={action.click} onChange={(e) => onChange({ ...action, click: e.target.value as Action["click"] })}>
          {CLICKS.map((c) => (
            <option key={c} value={c}>
              {t(`holo.clicks.${c}`)}
            </option>
          ))}
        </select>
        <select className={selectClass} value={action.kind} onChange={(e) => onChange({ ...action, kind: e.target.value as Action["kind"] })}>
          {ACTION_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`holo.actions.${k}`)}
            </option>
          ))}
        </select>
        <UiButton size="icon" variant="ghost" className="size-8" title={t("holo.remove")} onClick={onDelete}>
          <X />
        </UiButton>
      </div>
      {needsValue && (
        <UiInput className="h-8 font-mono text-xs" placeholder={t(`holo.values.${action.kind}`)} value={action.value} onChange={(e) => onChange({ ...action, value: e.target.value })} />
      )}
    </div>
  );
}

export function HoloInspector({ hologram, page, part, onChange, onSelect }: { hologram: Hologram; page: number; part: Part; onChange(h: Hologram): void; onSelect(p: Part): void }) {
  const { t } = useTranslation();
  const set = (patch: Partial<Hologram>) => onChange({ ...hologram, ...patch });
  const current = hologram.pages[page] ?? hologram.pages[0];
  const setPage = (patch: Partial<typeof current>) => set({ pages: hologram.pages.map((p, i) => (i === page ? { ...p, ...patch } : p)) });

  if (part) {
    const index = part.line;
    const line = current?.lines[index];
    if (!line) return null;
    const put = (patch: Partial<Line>) => setPage({ lines: current.lines.map((l, i) => (i === index ? { ...l, ...patch } : l)) });
    const lines = current.lines;
    return (
      <div className="grid gap-3 p-3">
        <div className="flex items-center">
          <span className="flex-1 text-xs font-medium text-muted-foreground uppercase">{t("holo.line", { n: index + 1 })}</span>
          <UiButton
            size="icon"
            variant="ghost"
            className="size-7"
            title={`${t("holo.up")} · ${t("shift.toTop")}`}
            disabled={index === 0}
            onClick={(e) => {
              const to = e.shiftKey ? 0 : index - 1;
              setPage({ lines: move(lines, index, to) });
              onSelect({ line: to });
            }}
          >
            <ArrowUp />
          </UiButton>
          <UiButton
            size="icon"
            variant="ghost"
            className="size-7"
            title={`${t("holo.down")} · ${t("shift.toBottom")}`}
            disabled={index === lines.length - 1}
            onClick={(e) => {
              const to = e.shiftKey ? lines.length - 1 : index + 1;
              setPage({ lines: move(lines, index, to) });
              onSelect({ line: to });
            }}
          >
            <ArrowDown />
          </UiButton>
          <UiButton
            size="icon"
            variant="ghost"
            className="size-7"
            title={t("holo.duplicate")}
            onClick={() => (setPage({ lines: [...lines.slice(0, index + 1), { ...line }, ...lines.slice(index + 1)] }), onSelect({ line: index + 1 }))}
          >
            <Copy />
          </UiButton>
          <UiButton size="icon" variant="ghost" className="size-7" title={t("holo.remove")} onClick={() => (setPage({ lines: lines.filter((_, i) => i !== index) }), onSelect(null))}>
            <Trash2 />
          </UiButton>
        </div>
        <Field label={t("holo.lineKind")}>
          <select
            className={selectClass}
            value={line.kind}
            onChange={(e) => {
              const kind = e.target.value as Line["kind"];
              put({
                kind,
                height: LINE_HEIGHTS[kind],
                skin: (kind === "head" || kind === "smallHead") && !line.skin ? "%player_name%" : line.skin,
                material: kind === "entity" ? "minecraft:zombie" : line.kind === "entity" ? "minecraft:diamond" : line.material,
              })
            }}
          >
            {LINE_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`holo.kinds.${k}`)}
              </option>
            ))}
          </select>
        </Field>
        {line.kind === "text" && <Text label={t("holo.text")} hint={t("holo.textHint")} value={line.text} onChange={(text) => put({ text })} />}
        {line.kind === "icon" && (
          <>
            <MaterialField label={t("holo.item")} value={line.material} onChange={(material) => put({ material })} />
            <Field label={t("holo.modelData")} hint={t("holo.modelDataHint")}>
              <UiInput
                type="number"
                className="h-8"
                min={0}
                value={line.modelData ?? ""}
                onChange={(e) => {
                  const n = Number.parseInt(e.target.value, 10);
                  put({ modelData: e.target.value.trim() === "" || !Number.isFinite(n) || n < 0 ? null : n });
                }}
              />
            </Field>
          </>
        )}
        {(line.kind === "head" || line.kind === "smallHead") && <Text label={t("holo.skin")} hint={t("holo.skinHint")} value={line.skin} onChange={(skin) => put({ skin })} />}
        {line.kind === "entity" && <Text label={t("holo.entity")} hint={t("holo.entityHint")} value={line.material} onChange={(material) => put({ material })} />}
        <Num label={t("holo.height")} value={line.height} min={0} max={10} step={0.05} onChange={(height) => put({ height })} />
        <Text label={t("holo.permission")} hint={t("holo.permissionHint")} value={line.permission} onChange={(permission) => put({ permission })} />
      </div>
    );
  }

  const unknown = unknownPlaceholders(hologram, "Steve");
  const loc = hologram.location;
  const setLoc = (patch: Partial<typeof loc>) => set({ location: { ...loc, ...patch } });
  return (
    <div className="grid gap-3 p-3">
      <span className="text-xs font-medium text-muted-foreground uppercase">{t("holo.settings")}</span>
      <Text label={t("holo.world")} value={loc.world} onChange={(world) => setLoc({ world })} />
      <div className="grid grid-cols-3 gap-2">
        <Num label="X" value={loc.x} step={0.5} onChange={(x) => setLoc({ x })} />
        <Num label="Y" value={loc.y} step={0.5} onChange={(y) => setLoc({ y })} />
        <Num label="Z" value={loc.z} step={0.5} onChange={(z) => setLoc({ z })} />
      </div>
      <p className="-mt-1.5 text-[11px] leading-snug text-muted-foreground/80">{t("holo.locationHint")}</p>
      <div className="grid grid-cols-2 gap-2">
        <Num label={t("holo.displayRange")} value={hologram.displayRange} min={1} max={256} onChange={(n) => set({ displayRange: Math.round(n) })} />
        <Num label={t("holo.updateRange")} value={hologram.updateRange} min={1} max={256} onChange={(n) => set({ updateRange: Math.round(n) })} />
        <Num label={t("holo.updateInterval")} value={hologram.updateInterval} min={1} max={72000} onChange={(n) => set({ updateInterval: Math.round(n) })} />
        <Num label={t("holo.facing")} value={hologram.facing} min={-180} max={180} step={45} onChange={(facing) => set({ facing })} />
      </div>
      <Check label={t("holo.downOrigin")} checked={hologram.downOrigin} onChange={(downOrigin) => set({ downOrigin })} />

      <div className="grid gap-1.5 border-t pt-3">
        <span className="text-xs text-muted-foreground">{t("holo.clicksTitle", { n: page + 1 })}</span>
        {current.actions.map((a, i) => (
          <ActionRow
            // biome-ignore lint/suspicious/noArrayIndexKey: actions are positional
            key={i}
            action={a}
            onChange={(next) => setPage({ actions: current.actions.map((x, j) => (j === i ? next : x)) })}
            onDelete={() => setPage({ actions: current.actions.filter((_, j) => j !== i) })}
          />
        ))}
        <UiButton size="sm" variant="outline" className="h-7" onClick={() => setPage({ actions: [...current.actions, newAction()] })}>
          <Plus data-icon="inline-start" />
          {t("holo.addAction")}
        </UiButton>
      </div>

      {(unknown.length > 0 || Object.keys(hologram.preview).length > 0) && (
        <div className="grid gap-1.5 border-t pt-3">
          <span className="text-xs text-muted-foreground">{t("holo.testValues")}</span>
          {[...new Set([...unknown, ...Object.keys(hologram.preview)])].sort().map((key) => (
            <div key={key} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-1">
              <span className="truncate font-mono text-[11px]" title={`%${key}%`}>
                %{key}%
              </span>
              <UiInput
                className="h-7 text-xs"
                value={hologram.preview[key] ?? ""}
                onChange={(e) => {
                  const preview = { ...hologram.preview };
                  if (e.target.value) preview[key] = e.target.value;
                  else delete preview[key];
                  set({ preview });
                }}
              />
            </div>
          ))}
          <span className="text-[11px] leading-snug text-muted-foreground/80">{t("holo.testValuesHint")}</span>
        </div>
      )}
    </div>
  );
}
