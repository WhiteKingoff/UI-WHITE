import { ChevronDown, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ItemIcon, useHasIcon } from "@/features/assets/ItemIcon";
import { ItemPicker } from "@/features/assets/ItemPicker";
import { GlyphPalette, insertGlyph, PackField } from "@/features/assets/pack";
import { IconButton, PanelTitle } from "@/features/pixel/controls";
import { cn } from "@/lib/utils";
import { ItemTooltip } from "./mctext";
import { ACTION_KINDS, type Action, type ActionKind, CLICKS, type Click, COMMON_MATERIALS, type Item, type Menu, needsValue } from "./model";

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

const selectClass =
  "h-8 w-full rounded-md border bg-background px-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function MenuSettings({
  menu,
  textures,
  onChange,
  onRows,
}: {
  menu: Menu;
  textures: string[];
  onChange(patch: Partial<Menu>): void;
  onRows(rows: number): void;
}) {
  const { t } = useTranslation();
  return (
    <section>
      <PanelTitle>{t("menu.settings")}</PanelTitle>
      <div className="grid gap-3 p-3">
        <Field label={t("menu.title")} hint={t("menu.colorHint")}>
          <Input value={menu.title} maxLength={120} onChange={(e) => onChange({ title: e.target.value })} />
        </Field>
        <Field label={t("menu.command")} hint={t("menu.commandHint")}>
          <Input
            className="font-mono"
            value={menu.command}
            maxLength={32}
            spellCheck={false}
            onChange={(e) => onChange({ command: e.target.value.replace(/^\/+|\s/g, "").toLowerCase() })}
          />
        </Field>
        <Field label={t("menu.rows")}>
          <div className="flex gap-1">
            {[1, 2, 3, 4, 5, 6].map((rows) => (
              <button
                key={rows}
                type="button"
                aria-pressed={rows === menu.rows}
                onClick={() => onRows(rows)}
                className={cn(
                  "h-8 flex-1 rounded-md border font-mono text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  rows === menu.rows ? "border-primary bg-primary/15" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {rows}
              </button>
            ))}
          </div>
        </Field>
        <Field label={t("menu.background")} hint={t("menu.backgroundHint")}>
          <select className={selectClass} value={menu.background ?? ""} onChange={(e) => onChange({ background: e.target.value || null })}>
            <option value="">{t("menu.backgroundNone")}</option>
            {/* Keep a texture that was deleted selectable, so the reference is visible. */}
            {[...new Set([...textures, ...(menu.background ? [menu.background] : [])])].map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </Field>
        <PackField />
        <GlyphPalette onInsert={(glyph) => onChange({ title: insertGlyph(menu.title, glyph) })} />
      </div>
    </section>
  );
}

function ActionList({ actions, menus, onChange }: { actions: Action[]; menus: string[]; onChange(actions: Action[]): void }) {
  const { t } = useTranslation();
  const patch = (index: number, change: Partial<Action>) => onChange(actions.map((a, i) => (i === index ? { ...a, ...change } : a)));
  return (
    <div className="grid gap-1.5">
      {actions.map((action, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: actions are an ordered list without ids
        <div key={i} className="grid grid-cols-[minmax(0,1fr)_auto] gap-1">
          <select
            aria-label={t("menu.actionType")}
            className={selectClass}
            value={action.type}
            onChange={(e) => {
              const type = e.target.value as ActionKind;
              patch(i, { type, value: needsValue(type) ? action.value : "" });
            }}
          >
            {ACTION_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {t(`menu.actions.${kind}`)}
              </option>
            ))}
          </select>
          <IconButton title={t("menu.actionRemove")} className="size-8" onClick={() => onChange(actions.filter((_, j) => j !== i))}>
            <Trash2 />
          </IconButton>
          {needsValue(action.type) &&
            (action.type === "openMenu" ? (
              <select
                aria-label={t("menu.actions.openMenu")}
                className={cn(selectClass, "col-span-2", !action.value && "border-destructive")}
                value={action.value}
                onChange={(e) => patch(i, { value: e.target.value })}
              >
                <option value="">—</option>
                {[...new Set([...menus, ...(action.value ? [action.value] : [])])].map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
              </select>
            ) : (
              <Input
                aria-label={t(`menu.actions.${action.type}`)}
                aria-invalid={!action.value.trim()}
                className="col-span-2 font-mono text-xs"
                spellCheck={false}
                placeholder={t(`menu.actionPlaceholder.${action.type}`)}
                value={action.value}
                onChange={(e) => patch(i, { value: e.target.value })}
              />
            ))}
        </div>
      ))}
      <Button variant="outline" size="sm" onClick={() => onChange([...actions, { type: "player", value: "" }])}>
        <Plus data-icon="inline-start" />
        {t("menu.actionAdd")}
      </Button>
    </div>
  );
}

export function ItemInspector({
  item,
  menus,
  onChange,
  onDelete,
}: {
  item: Item;
  /** Ids of the other menus in the project, for "open menu" actions. */
  menus: string[];
  onChange(patch: Partial<Item>): void;
  onDelete(): void;
}) {
  const { t } = useTranslation();
  const [click, setClick] = useState<Click>("left");
  const [picking, setPicking] = useState(false);
  const hasIcon = useHasIcon(item.material);
  const isHead = item.material.replace(/^minecraft:/, "") === "player_head";

  return (
    <section>
      <PanelTitle
        actions={
          <IconButton title={t("menu.itemDelete")} onClick={onDelete}>
            <Trash2 />
          </IconButton>
        }
      >
        {t("menu.item")}
      </PanelTitle>
      <div className="grid gap-3 p-3">
        <ItemTooltip name={item.name} lore={item.lore} fallbackName={item.material.replace(/^minecraft:/, "")} />

        <div className="grid grid-cols-[minmax(0,1fr)_3.25rem] gap-2">
          <Field label={t("menu.material")}>
            <div className="flex gap-1">
              <button
                type="button"
                title={t("assets.pick")}
                aria-label={t("assets.pick")}
                aria-expanded={picking}
                onClick={() => setPicking((v) => !v)}
                className={cn(
                  "grid h-8 w-10 shrink-0 grid-cols-[auto_auto] place-items-center rounded-md border px-0.5 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
                  picking && "bg-muted",
                )}
              >
                {hasIcon ? <ItemIcon material={item.material} size={24} /> : <span className="size-4 rounded-sm bg-muted-foreground/40" />}
                <ChevronDown className={cn("size-3 text-muted-foreground transition-transform", picking && "rotate-180")} />
              </button>
            <Input
              className="font-mono text-xs"
              list="nx-materials"
              spellCheck={false}
              value={item.material}
              aria-invalid={!/^(minecraft:)?[a-z0-9_]+$/.test(item.material)}
              onChange={(e) => onChange({ material: e.target.value.trim().toLowerCase() })}
            />
            </div>
          </Field>
          <Field label={t("menu.amount")}>
            <Input
              className="font-mono"
              inputMode="numeric"
              value={item.amount}
              onChange={(e) => onChange({ amount: Math.max(1, Math.min(64, Number(e.target.value.replace(/\D/g, "")) || 1)) })}
            />
          </Field>
        </div>
        {picking && (
          <ItemPicker
            value={item.material}
            onPick={(material) => {
              onChange({ material });
              setPicking(false);
            }}
          />
        )}
        <datalist id="nx-materials">
          {COMMON_MATERIALS.map((id) => (
            <option key={id} value={id} />
          ))}
        </datalist>

        {isHead && (
          <Field label={t("menu.head")} hint={t("menu.headHint")}>
            <Input className="font-mono text-xs" spellCheck={false} value={item.head} onChange={(e) => onChange({ head: e.target.value.trim() })} />
          </Field>
        )}

        <Field label={t("menu.name")}>
          <Input className="font-mono text-xs" spellCheck={false} value={item.name} onChange={(e) => onChange({ name: e.target.value })} />
        </Field>
        <Field label={t("menu.lore")} hint={t("menu.colorHint")}>
          <Textarea
            className="font-mono text-xs"
            rows={4}
            spellCheck={false}
            value={item.lore.join("\n")}
            onChange={(e) => onChange({ lore: e.target.value === "" ? [] : e.target.value.split("\n") })}
          />
        </Field>

        <div className="grid grid-cols-2 items-end gap-2">
          <Field label={t("menu.modelData")}>
            <Input
              className="font-mono"
              inputMode="numeric"
              placeholder="—"
              value={item.modelData ?? ""}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, "").slice(0, 9);
                onChange({ modelData: digits === "" ? null : Number(digits) });
              }}
            />
          </Field>
          <label className="flex h-8 items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-primary" checked={item.glow} onChange={(e) => onChange({ glow: e.target.checked })} />
            {t("menu.glow")}
          </label>
        </div>

        <p className="text-[11px] leading-snug text-muted-foreground">
          {t("menu.slots")}: <span className="font-mono text-foreground">{item.slots.join(", ")}</span> · {t("menu.slotsHint")}
        </p>
      </div>

      <PanelTitle>{t("menu.clicks")}</PanelTitle>
      <div className="grid gap-2 p-3">
        <div className="flex flex-wrap gap-1">
          {CLICKS.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={c === click}
              onClick={() => setClick(c)}
              className={cn(
                "h-7 rounded-md px-2 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                c === click ? "bg-primary/20 text-foreground ring-1 ring-primary/60" : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {t(`menu.click.${c}`)}
              {item.actions[c].length > 0 && <span className="ml-1 font-mono opacity-70">{item.actions[c].length}</span>}
            </button>
          ))}
        </div>
        <ActionList actions={item.actions[click]} menus={menus} onChange={(list) => onChange({ actions: { ...item.actions, [click]: list } })} />
      </div>
    </section>
  );
}
