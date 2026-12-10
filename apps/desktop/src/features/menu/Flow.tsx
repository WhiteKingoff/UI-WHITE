/**
 * The scenario of a menu item drawn as a flow: what a click checks, what it
 * runs when the checks pass and what it runs when they fail.
 *
 * It edits the same data as the inspector, only laid out as blocks.
 */
import { Play, Plus, Timer, Trash2, X } from "lucide-react";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { ItemIcon, useHasIcon } from "@/features/assets/ItemIcon";
import { shortId } from "@/features/assets/mc";
import { IconButton } from "@/features/pixel/controls";
import { cn } from "@/lib/utils";
import { ConditionList } from "./Inspector";
import { ACTION_KINDS, type Action, type ActionKind, type Click, type Condition, type Gate, type Item, type Menu, needsValue, newCondition } from "./model";
import { NumberField } from "@/components/NumberField";

const TABS = ["left", "right", "middle", "shiftLeft", "shiftRight", "states", "open", "close"] as const;
type Tab = (typeof TABS)[number];
const isClick = (tab: Tab): tab is Click => tab !== "states" && tab !== "open" && tab !== "close";

/** Each kind of block has its own sign and colour, so a flow reads at a glance. */
const KIND: Record<ActionKind, { sign: string; color: string }> = {
  console: { sign: "$", color: "text-emerald-400" },
  player: { sign: ">", color: "text-sky-400" },
  message: { sign: "✉", color: "text-blue-400" },
  sound: { sign: "♪", color: "text-pink-400" },
  openMenu: { sign: "▦", color: "text-violet-400" },
  close: { sign: "✕", color: "text-red-400" },
  refresh: { sign: "↻", color: "text-amber-400" },
};

const NODE = "w-60 rounded-lg border bg-card shadow-sm";

function Start() {
  return (
    <span className="flex h-7 items-center gap-1.5 rounded-full border border-emerald-500/50 bg-emerald-500/10 px-3 font-mono text-[11px] font-semibold tracking-wider text-emerald-400">
      <Play className="size-3 fill-current" />
      START
    </span>
  );
}

/** The line from one block down to the next, or across to it in a row. */
function Wire({ label, row }: { label?: string; row?: boolean }) {
  if (row) {
    return (
      <span className="relative block h-px w-6 shrink-0 bg-muted-foreground/50 after:absolute after:top-1/2 after:right-0 after:size-1.5 after:-translate-y-1/2 after:rotate-45 after:border-t after:border-r after:border-muted-foreground/70 after:content-['']">
        {label && <span className="absolute bottom-1 left-0 font-mono text-[10px] font-semibold text-orange-400">{label}</span>}
      </span>
    );
  }
  return (
    <span className="relative block h-5 w-px bg-muted-foreground/50 after:absolute after:bottom-0 after:left-1/2 after:size-1.5 after:-translate-x-1/2 after:rotate-45 after:border-r after:border-b after:border-muted-foreground/70 after:content-['']">
      {label && <span className="absolute top-1/2 left-2 -translate-y-1/2 font-mono text-[10px] font-semibold text-orange-400">{label}</span>}
    </span>
  );
}

function AddBlock({ label, onClick }: { label: string; onClick(): void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-8 w-60 items-center justify-center gap-1.5 rounded-lg border border-dashed text-xs text-muted-foreground outline-none hover:border-primary/60 hover:bg-primary/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Plus className="size-3.5" />
      {label}
    </button>
  );
}

const fieldClass = "mt-1 w-full bg-transparent font-mono text-xs text-muted-foreground outline-none placeholder:text-muted-foreground/40 focus:text-foreground";

function ActionNode({ action, menus, onChange, onRemove }: { action: Action; menus: string[]; onChange(change: Partial<Action>): void; onRemove(): void }) {
  const { t } = useTranslation();
  const kind = KIND[action.type];
  return (
    <div className={cn(NODE, "group px-3 py-2")}>
      <div className="flex items-center gap-1.5">
        <span className={cn("w-3.5 text-center font-mono text-sm font-bold", kind.color)}>{kind.sign}</span>
        <select
          aria-label={t("menu.actionType")}
          className={cn("min-w-0 flex-1 cursor-pointer appearance-none bg-transparent font-mono text-[13px] font-semibold outline-none", kind.color)}
          value={action.type}
          onChange={(e) => {
            const type = e.target.value as ActionKind;
            onChange({ type, value: needsValue(type) ? action.value : "" });
          }}
        >
          {ACTION_KINDS.map((k) => (
            <option key={k} value={k} className="bg-popover text-foreground">
              {t(`menu.actions.${k}`)}
            </option>
          ))}
        </select>
        <button
          type="button"
          title={t("menu.actionRemove")}
          aria-label={t("menu.actionRemove")}
          onClick={onRemove}
          className="rounded p-0.5 text-muted-foreground opacity-0 outline-none group-hover:opacity-100 hover:bg-muted hover:text-foreground focus-visible:opacity-100"
        >
          <X className="size-3.5" />
        </button>
      </div>
      {needsValue(action.type) &&
        (action.type === "openMenu" ? (
          <select aria-label={t("menu.actions.openMenu")} className={cn(fieldClass, "cursor-pointer")} value={action.value} onChange={(e) => onChange({ value: e.target.value })}>
            <option value="" className="bg-popover text-foreground">
              —
            </option>
            {[...new Set([...menus, ...(action.value ? [action.value] : [])])].map((id) => (
              <option key={id} value={id} className="bg-popover text-foreground">
                {id}
              </option>
            ))}
          </select>
        ) : (
          <input
            aria-label={t(`menu.actions.${action.type}`)}
            className={fieldClass}
            spellCheck={false}
            placeholder={t(`menu.actionPlaceholder.${action.type}`)}
            value={action.value}
            onChange={(e) => onChange({ value: e.target.value })}
          />
        ))}
    </div>
  );
}

/** Blocks that run one after another: down a column, or left to right in a row. */
function Chain({ actions, menus, onChange, row }: { actions: Action[]; menus: string[]; onChange(actions: Action[]): void; row?: boolean }) {
  const { t } = useTranslation();
  return (
    <div className={cn("flex items-center", row ? "flex-row" : "flex-col")}>
      {actions.map((action, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: actions are an ordered list without ids
        <Fragment key={i}>
          <ActionNode
            action={action}
            menus={menus}
            onChange={(change) => onChange(actions.map((a, j) => (j === i ? { ...a, ...change } : a)))}
            onRemove={() => onChange(actions.filter((_, j) => j !== i))}
          />
          <Wire row={row} />
        </Fragment>
      ))}
      <AddBlock label={t("menu.actionAdd")} onClick={() => onChange([...actions, { type: "player", value: "" }])} />
    </div>
  );
}

/** What a click checks first: a cooldown and conditions, passing on to the actions. */
function Checks({ gate, setGate }: { gate: Gate; setGate(patch: Partial<Gate>): void }) {
  const { t } = useTranslation();
  return (
    <div className={cn(NODE, "overflow-hidden")}>
      <div className="grid gap-2 px-3 py-2">
        <span className="font-mono text-[13px] font-semibold text-orange-400">◆ {t("menu.flowConditions")}</span>
        {gate.cooldown > 0 ? (
          <div className="flex items-center gap-1.5 text-xs">
            <Timer className="size-3.5 shrink-0 text-orange-400" />
            <span className="flex-1">{t("menu.cooldown")}</span>
            <NumberField
              min={1}
              max={86400}
              aria-label={t("menu.cooldownSeconds")}
              className="h-7 w-20 font-mono text-xs"
              value={gate.cooldown}
              onCommit={(cooldown) => setGate({ cooldown })}
            />
            <span className="text-muted-foreground">{t("menu.seconds")}</span>
            <IconButton title={t("menu.cooldownRemove")} className="size-7" onClick={() => setGate({ cooldown: 0 })}>
              <Trash2 />
            </IconButton>
          </div>
        ) : (
          <Button variant="outline" size="sm" onClick={() => setGate({ cooldown: 10 })}>
            <Timer data-icon="inline-start" />
            {t("menu.cooldownAdd")}
          </Button>
        )}
        <ConditionList conditions={gate.conditions} onChange={(conditions) => setGate({ conditions })} />
      </div>
      <div className="border-t border-emerald-500/30 bg-emerald-500/15 py-1 text-center font-mono text-[11px] font-semibold tracking-wider text-emerald-400">PASS ▾</div>
    </div>
  );
}

function ClickFlow({ item, click, menus, onChange, row }: { item: Item; click: Click; menus: string[]; onChange(patch: Partial<Item>): void; row?: boolean }) {
  const { t } = useTranslation();
  const gate = item.gates[click];
  const setGate = (patch: Partial<typeof gate>) => onChange({ gates: { ...item.gates, [click]: { ...gate, ...patch } } });
  const guarded = gate.conditions.length > 0 || gate.cooldown > 0;
  if (row) {
    // Left to right: start, the checks, what runs; what runs instead on the line below.
    return (
      <div className="grid gap-3">
        <div className="flex items-center">
          <Start />
          <Wire row />
          {guarded ? <Checks gate={gate} setGate={setGate} /> : (
            <div className="grid gap-1.5">
              <AddBlock label={t("menu.conditionAdd")} onClick={() => setGate({ conditions: [newCondition()] })} />
              <AddBlock label={t("menu.cooldownAdd")} onClick={() => setGate({ cooldown: 10 })} />
            </div>
          )}
          <Wire row />
          <Chain row actions={item.actions[click]} menus={menus} onChange={(list) => onChange({ actions: { ...item.actions, [click]: list } })} />
        </div>
        {guarded && (
          <div className="flex items-center pl-[7.5rem]">
            <span className="rounded bg-orange-600 px-2 py-0.5 font-mono text-[11px] font-semibold tracking-wider text-white">DENY ▸</span>
            <Wire row />
            <Chain row actions={gate.deny} menus={menus} onChange={(deny) => setGate({ deny })} />
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="flex items-start">
      <div className="flex flex-col items-center">
        <Start />
        <Wire />
        {guarded ? (
          <Checks gate={gate} setGate={setGate} />
        ) : (
          <div className="grid gap-1.5">
            <AddBlock label={t("menu.conditionAdd")} onClick={() => setGate({ conditions: [newCondition()] })} />
            <AddBlock label={t("menu.cooldownAdd")} onClick={() => setGate({ cooldown: 10 })} />
          </div>
        )}
        <Wire />
        <Chain actions={item.actions[click]} menus={menus} onChange={(list) => onChange({ actions: { ...item.actions, [click]: list } })} />
      </div>
      {guarded && (
        <>
          <div className="flex items-center pt-[58px]">
            <span className="rounded-r bg-orange-600 px-2 py-0.5 font-mono text-[11px] font-semibold tracking-wider text-white">DENY ▸</span>
            <span className="h-px w-8 bg-orange-500" />
          </div>
          <div className="pt-12">
            <Chain actions={gate.deny} menus={menus} onChange={(deny) => setGate({ deny })} />
          </div>
        </>
      )}
    </div>
  );
}

function StateIcon({ item }: { item: Item }) {
  const id = shortId(item.material);
  return useHasIcon(id) ? <ItemIcon material={id} size={20} /> : <span className="size-4 rounded-sm bg-muted-foreground/40" />;
}

function StatesFlow({ states, current, onState, onAddState, row }: { states: Item[]; current: string; onState(id: string): void; onAddState(): void; row?: boolean }) {
  const { t } = useTranslation();
  const describe = (c: Condition) =>
    `${c.negate ? `${t("menu.not")} ` : ""}${t(`menu.conditions.${c.type}`)}: ${c.value}${c.type === "placeholder" ? ` ${t(`menu.compares.${c.compare}`)} ${c.other}` : ""}`;
  return (
    <div className={cn("flex items-center", row ? "flex-row" : "flex-col")}>
      <Start />
      {states.map((state, i) => (
        <Fragment key={state.id}>
          <Wire row={row} label={i > 0 ? "DENY" : undefined} />
          <button
            type="button"
            aria-pressed={state.id === current}
            onClick={() => onState(state.id)}
            className={cn(NODE, "overflow-hidden text-left outline-none focus-visible:ring-2 focus-visible:ring-ring", state.id === current && "ring-2 ring-orange-400")}
          >
            <div className="grid gap-1 px-3 py-2">
              <span className="flex items-center gap-2 font-mono text-[13px] font-semibold">
                <StateIcon item={state} />
                <span className="truncate">
                  {i + 1} · {shortId(state.material)}
                </span>
              </span>
              {state.view.length > 0 ? (
                state.view.map((c, j) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: conditions are an ordered list without ids
                  <span key={j} className="truncate font-mono text-xs text-muted-foreground">
                    {describe(c)}
                  </span>
                ))
              ) : (
                <span className="font-mono text-xs text-muted-foreground">{t("menu.stateAlways")}</span>
              )}
            </div>
            <div className="border-t border-emerald-500/30 bg-emerald-500/15 py-1 text-center font-mono text-[11px] font-semibold tracking-wider text-emerald-400">
              PASS ▸ {t("menu.flowShow")}
            </div>
          </button>
        </Fragment>
      ))}
      <Wire row={row} />
      <AddBlock label={t("menu.stateAdd")} onClick={onAddState} />
    </div>
  );
}

export function FlowPanel({
  menu,
  item,
  states,
  menus,
  onItem,
  onMenu,
  onState,
  onAddState,
  row,
  collapsed,
  extra,
}: {
  /** Laid out left to right, for the strip under the canvas. */
  row?: boolean;
  /** Only the tabs are shown. */
  collapsed?: boolean;
  /** Shown at the end of the tab bar. */
  extra?: React.ReactNode;
  menu: Menu;
  /** The item whose scenario is shown; nothing is selected when absent. */
  item: Item | undefined;
  states: Item[];
  /** Ids of the other menus in the project, for "open menu" blocks. */
  menus: string[];
  onItem(patch: Partial<Item>): void;
  onMenu(patch: Partial<Menu>): void;
  onState(id: string): void;
  onAddState(): void;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>("left");
  const label = (id: Tab) => (isClick(id) ? t(`menu.click.${id}`) : t(`menu.flowTabs.${id}`));
  const count = (id: Tab) => (id === "open" ? menu.onOpen.length : id === "close" ? menu.onClose.length : !item ? 0 : id === "states" ? (states.length > 1 ? states.length : 0) : item.actions[id].length);

  return (
    <section data-tour="flow" className={cn("flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-card/60", row ? "border-t" : "rounded-xl border")}>
      <div className={cn("flex shrink-0 items-center gap-2 px-2", !collapsed && "border-b")}>
      <div role="tablist" className="flex min-w-0 flex-1 gap-0.5 overflow-x-auto [scrollbar-width:none]">
        {TABS.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={id === tab}
            onClick={() => setTab(id)}
            className={cn(
              "relative h-10 shrink-0 px-2.5 text-[13px] font-medium whitespace-nowrap outline-none focus-visible:text-foreground",
              id === tab
                ? "text-foreground after:absolute after:inset-x-1.5 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary after:content-['']"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {label(id)}
            {count(id) > 0 && <span className="ml-1 font-mono text-[11px] opacity-60">{count(id)}</span>}
          </button>
        ))}
      </div>
      {extra}
      </div>
      {!collapsed && (
      <div className={cn("canvas-backdrop min-h-0 flex-1 overflow-auto", row ? "p-4" : "p-6")}>
        <div className={cn("w-max", !row && "mx-auto")}>
          {tab === "open" || tab === "close" ? (
            <div className={cn("flex items-center", row ? "flex-row" : "flex-col")}>
              <Start />
              <Wire row={row} />
              <Chain
                row={row}
                actions={tab === "open" ? menu.onOpen : menu.onClose}
                menus={menus}
                onChange={(list) => onMenu(tab === "open" ? { onOpen: list } : { onClose: list })}
              />
            </div>
          ) : !item ? (
            <p className="max-w-64 rounded-xl border bg-card/90 p-5 text-center text-sm text-muted-foreground">{t("menu.flowPick")}</p>
          ) : tab === "states" ? (
            <StatesFlow row={row} states={states} current={item.id} onState={onState} onAddState={onAddState} />
          ) : (
            <ClickFlow row={row} item={item} click={tab} menus={menus} onChange={onItem} />
          )}
        </div>
      </div>
      )}
    </section>
  );
}
