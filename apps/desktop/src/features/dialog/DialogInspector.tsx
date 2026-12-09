import { ArrowDown, ArrowUp, Plus, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button as UiButton } from "@/components/ui/button";
import { Input as UiInput } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { ACTION_KINDS, AFTER_ACTIONS, type Button, DIALOG_KINDS, type Dialog, INPUT_KINDS, type Input, macros, newButton, type Part } from "./model";

const selectClass = "h-8 w-full rounded-md border bg-background px-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

function Field({ label, hint, warn, children }: { label: string; hint?: string; warn?: boolean; children: React.ReactNode }) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the control is passed as children
    <label className="grid gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
      {hint && <span className={cn("text-[11px] leading-snug", warn ? "text-destructive" : "text-muted-foreground/80")}>{hint}</span>}
    </label>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange(v: boolean): void }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

/** A number field that keeps what is typed until it is a number. */
function Num({ label, value, min, max, step = 1, onChange }: { label: string; value: number; min?: number; max?: number; step?: number; onChange(n: number): void }) {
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

const Text = ({ label, hint, value, rows = 1, onChange }: { label: string; hint?: string; value: string; rows?: number; onChange(v: string): void }) => (
  <Field label={label} hint={hint}>
    {rows > 1 ? (
      <Textarea rows={rows} className="min-h-0 font-mono text-xs" value={value} onChange={(e) => onChange(e.target.value)} />
    ) : (
      <UiInput className="h-8 font-mono text-xs" value={value} onChange={(e) => onChange(e.target.value)} />
    )}
  </Field>
);

function PartActions({ onUp, onDown, onDelete }: { onUp?(): void; onDown?(): void; onDelete(): void }) {
  const { t } = useTranslation();
  return (
    <div className="flex gap-0.5">
      <UiButton size="icon" variant="ghost" className="size-7" title={t("dialog.up")} disabled={!onUp} onClick={onUp}>
        <ArrowUp />
      </UiButton>
      <UiButton size="icon" variant="ghost" className="size-7" title={t("dialog.down")} disabled={!onDown} onClick={onDown}>
        <ArrowDown />
      </UiButton>
      <UiButton size="icon" variant="ghost" className="size-7" title={t("dialog.remove")} onClick={onDelete}>
        <Trash2 />
      </UiButton>
    </div>
  );
}

function move<T>(list: T[], from: number, to: number): T[] {
  const out = [...list];
  const [x] = out.splice(from, 1);
  out.splice(to, 0, x);
  return out;
}

function ButtonFields({ button, dialog, others, onChange }: { button: Button; dialog: Dialog; others: string[]; onChange(b: Button): void }) {
  const { t } = useTranslation();
  const set = (patch: Partial<Button>) => onChange({ ...button, ...patch });
  const keys = dialog.inputs.map((i) => i.key);
  const unknown = button.action === "command" ? macros(button.value).filter((m) => !keys.includes(m)) : [];
  return (
    <>
      <Text label={t("dialog.label")} value={button.label} onChange={(label) => set({ label })} />
      <Text label={t("dialog.tooltip")} value={button.tooltip} onChange={(tooltip) => set({ tooltip })} />
      <Num label={t("dialog.width")} value={button.width} min={1} max={1024} onChange={(width) => set({ width: Math.round(width) })} />
      <Field label={t("dialog.action")}>
        <select className={selectClass} value={button.action} onChange={(e) => set({ action: e.target.value as Button["action"] })}>
          {ACTION_KINDS.map((a) => (
            <option key={a} value={a}>
              {t(`dialog.actions.${a}`)}
            </option>
          ))}
        </select>
      </Field>
      {button.action === "dialog" ? (
        <Field label={t("dialog.target")}>
          <select className={selectClass} value={button.value} onChange={(e) => set({ value: e.target.value })}>
            <option value="">—</option>
            {others.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
        </Field>
      ) : (
        button.action !== "none" && (
          <>
            <Field
              label={t(`dialog.values.${button.action}`)}
              hint={unknown.length ? t("dialog.unknownMacro", { keys: unknown.join(", ") }) : button.action === "command" ? t("dialog.commandHint") : undefined}
              warn={unknown.length > 0}
            >
              <UiInput className="h-8 font-mono text-xs" value={button.value} onChange={(e) => set({ value: e.target.value })} />
            </Field>
            {button.action === "command" && keys.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {keys.map((key) => (
                  <button
                    key={key}
                    type="button"
                    className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px] hover:bg-muted/70"
                    onClick={() => set({ value: `${button.value}${button.value.endsWith(" ") || !button.value ? "" : " "}$(${key})` })}
                  >
                    $({key})
                  </button>
                ))}
              </div>
            )}
          </>
        )
      )}
    </>
  );
}

function InputFields({ input, taken, onChange }: { input: Input; taken: string[]; onChange(i: Input): void }) {
  const { t } = useTranslation();
  const set = (patch: Partial<Input>) => onChange({ ...input, ...patch });
  const badKey = !/^[A-Za-z0-9_]{1,32}$/.test(input.key) ? t("dialog.badKey") : taken.includes(input.key) ? t("dialog.keyTaken") : null;
  return (
    <>
      <Field label={t("dialog.inputKind")}>
        <select className={selectClass} value={input.kind} onChange={(e) => set({ kind: e.target.value as Input["kind"] })}>
          {INPUT_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`dialog.inputs.${k}`)}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("dialog.key")} hint={badKey ?? t("dialog.keyHint", { key: input.key })} warn={!!badKey}>
        <UiInput className={cn("h-8 font-mono text-xs", badKey && "border-destructive")} value={input.key} onChange={(e) => set({ key: e.target.value })} />
      </Field>
      <Text label={t("dialog.label")} value={input.label} onChange={(label) => set({ label })} />
      {(input.kind === "text" || input.kind === "choice") && <Check label={t("dialog.labelVisible")} checked={input.labelVisible} onChange={(labelVisible) => set({ labelVisible })} />}
      {input.kind !== "toggle" && <Num label={t("dialog.width")} value={input.width} min={1} max={1024} onChange={(width) => set({ width: Math.round(width) })} />}
      {input.kind === "text" && (
        <>
          <Text label={t("dialog.initial")} value={input.initial} onChange={(initial) => set({ initial })} />
          <div className="grid grid-cols-2 gap-2">
            <Num label={t("dialog.maxLength")} value={input.maxLength} min={1} max={4096} onChange={(maxLength) => set({ maxLength: Math.round(maxLength) })} />
            <Num label={t("dialog.lines")} value={input.lines} min={1} max={50} onChange={(lines) => set({ lines: Math.round(lines) })} />
          </div>
        </>
      )}
      {input.kind === "toggle" && (
        <>
          <Check label={t("dialog.onAtStart")} checked={input.initial === "true"} onChange={(on) => set({ initial: on ? "true" : "false" })} />
          <div className="grid grid-cols-2 gap-2">
            <Text label={t("dialog.onTrue")} value={input.onTrue} onChange={(onTrue) => set({ onTrue })} />
            <Text label={t("dialog.onFalse")} value={input.onFalse} onChange={(onFalse) => set({ onFalse })} />
          </div>
        </>
      )}
      {input.kind === "range" && (
        <div className="grid grid-cols-2 gap-2">
          <Num label={t("dialog.start")} value={input.start} step={0.5} onChange={(start) => set({ start })} />
          <Num label={t("dialog.end")} value={input.end} step={0.5} onChange={(end) => set({ end })} />
          <Num label={t("dialog.step")} value={input.step} min={0} step={0.5} onChange={(step) => set({ step })} />
          <Text label={t("dialog.initial")} value={input.initial} onChange={(initial) => set({ initial })} />
        </div>
      )}
      {input.kind === "choice" && (
        <div className="grid gap-1.5">
          <span className="text-xs text-muted-foreground">{t("dialog.options")}</span>
          {input.options.map((o, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: options are positional while their ids are edited
            <div key={i} className="grid grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-1">
              <input
                type="radio"
                title={t("dialog.optionInitial")}
                checked={o.initial}
                onChange={() => set({ options: input.options.map((x, j) => ({ ...x, initial: j === i })) })}
              />
              <UiInput className="h-7 font-mono text-xs" placeholder="id" value={o.id} onChange={(e) => set({ options: input.options.map((x, j) => (j === i ? { ...x, id: e.target.value } : x)) })} />
              <UiInput
                className="h-7 text-xs"
                placeholder={t("dialog.optionDisplay")}
                value={o.display}
                onChange={(e) => set({ options: input.options.map((x, j) => (j === i ? { ...x, display: e.target.value } : x)) })}
              />
              <UiButton size="icon" variant="ghost" className="size-7" onClick={() => set({ options: input.options.filter((_, j) => j !== i) })}>
                <X />
              </UiButton>
            </div>
          ))}
          <UiButton
            size="sm"
            variant="outline"
            className="h-7"
            onClick={() => set({ options: [...input.options, { id: `option${input.options.length + 1}`, display: "", initial: input.options.length === 0 }] })}
          >
            <Plus data-icon="inline-start" />
            {t("dialog.addOption")}
          </UiButton>
        </div>
      )}
    </>
  );
}

export function DialogInspector({
  dialog,
  namespace,
  part,
  others,
  onChange,
  onSelect,
}: {
  dialog: Dialog;
  namespace: string;
  part: Part;
  others: string[];
  onChange(d: Dialog): void;
  onSelect(p: Part): void;
}) {
  const { t } = useTranslation();
  const set = (patch: Partial<Dialog>) => onChange({ ...dialog, ...patch });

  if (part?.kind === "body") {
    const b = dialog.body[part.index];
    if (!b) return null;
    const put = (patch: Partial<typeof b>) => set({ body: dialog.body.map((x, i) => (i === part.index ? { ...x, ...patch } : x)) });
    return (
      <div className="grid gap-3 p-3">
        <div className="flex items-center">
          <span className="flex-1 text-xs font-medium text-muted-foreground uppercase">{t(`dialog.bodyKinds.${b.kind}`)}</span>
          <PartActions
            onUp={part.index > 0 ? () => (set({ body: move(dialog.body, part.index, part.index - 1) }), onSelect({ kind: "body", index: part.index - 1 })) : undefined}
            onDown={part.index < dialog.body.length - 1 ? () => (set({ body: move(dialog.body, part.index, part.index + 1) }), onSelect({ kind: "body", index: part.index + 1 })) : undefined}
            onDelete={() => (set({ body: dialog.body.filter((_, i) => i !== part.index) }), onSelect(null))}
          />
        </div>
        {b.kind === "item" && (
          <div className="grid grid-cols-[minmax(0,1fr)_5rem] gap-2">
            <Text label={t("dialog.material")} value={b.material} onChange={(material) => put({ material })} />
            <Num label={t("dialog.count")} value={b.count} min={1} max={99} onChange={(count) => put({ count: Math.round(count) })} />
          </div>
        )}
        <Text label={b.kind === "item" ? t("dialog.description") : t("dialog.text")} hint={t("dialog.textHint")} rows={4} value={b.text} onChange={(text) => put({ text })} />
        <Num label={t("dialog.width")} value={b.width} min={1} max={1024} onChange={(width) => put({ width: Math.round(width) })} />
      </div>
    );
  }

  if (part?.kind === "input") {
    const input = dialog.inputs[part.index];
    if (!input) return null;
    return (
      <div className="grid gap-3 p-3">
        <div className="flex items-center">
          <span className="flex-1 text-xs font-medium text-muted-foreground uppercase">{t(`dialog.inputs.${input.kind}`)}</span>
          <PartActions
            onUp={part.index > 0 ? () => (set({ inputs: move(dialog.inputs, part.index, part.index - 1) }), onSelect({ kind: "input", index: part.index - 1 })) : undefined}
            onDown={
              part.index < dialog.inputs.length - 1 ? () => (set({ inputs: move(dialog.inputs, part.index, part.index + 1) }), onSelect({ kind: "input", index: part.index + 1 })) : undefined
            }
            onDelete={() => (set({ inputs: dialog.inputs.filter((_, i) => i !== part.index) }), onSelect(null))}
          />
        </div>
        <InputFields
          input={input}
          taken={dialog.inputs.filter((_, i) => i !== part.index).map((i) => i.key)}
          onChange={(next) => set({ inputs: dialog.inputs.map((x, i) => (i === part.index ? next : x)) })}
        />
      </div>
    );
  }

  if (part?.kind === "button" || part?.kind === "exit") {
    const isExit = part.kind === "exit";
    const index = part.kind === "button" ? part.index : 0;
    const b = isExit ? dialog.exit : dialog.buttons[index];
    if (!b) return null;
    const fixed = dialog.kind === "notice" || dialog.kind === "confirmation";
    const title = isExit
      ? t("dialog.exitButton")
      : dialog.kind === "confirmation"
        ? t(index === 0 ? "dialog.yesButton" : "dialog.noButton")
        : dialog.kind === "list"
          ? t("dialog.listButtons")
          : t("dialog.button");
    return (
      <div className="grid gap-3 p-3">
        <div className="flex items-center">
          <span className="flex-1 text-xs font-medium text-muted-foreground uppercase">{title}</span>
          {isExit ? (
            <UiButton size="icon" variant="ghost" className="size-7" title={t("dialog.remove")} onClick={() => (set({ exit: null }), onSelect(null))}>
              <Trash2 />
            </UiButton>
          ) : (
            !fixed &&
            dialog.kind !== "list" && (
              <PartActions
                onUp={index > 0 ? () => (set({ buttons: move(dialog.buttons, index, index - 1) }), onSelect({ kind: "button", index: index - 1 })) : undefined}
                onDown={index < dialog.buttons.length - 1 ? () => (set({ buttons: move(dialog.buttons, index, index + 1) }), onSelect({ kind: "button", index: index + 1 })) : undefined}
                onDelete={() => (set({ buttons: dialog.buttons.filter((_, i) => i !== index) }), onSelect(null))}
              />
            )
          )}
        </div>
        {dialog.kind === "list" && !isExit ? (
          <Num label={t("dialog.buttonWidth")} value={b.width} min={1} max={1024} onChange={(width) => set({ buttons: [{ ...b, width: Math.round(width) }] })} />
        ) : (
          <ButtonFields
            button={b}
            dialog={dialog}
            others={others}
            onChange={(next) => (isExit ? set({ exit: next }) : set({ buttons: dialog.buttons.map((x, i) => (i === index ? next : x)) }))}
          />
        )}
      </div>
    );
  }

  // The dialog itself.
  const changeKind = (kind: Dialog["kind"]) => {
    let buttons = dialog.buttons;
    if (kind === "confirmation") buttons = [buttons[0] ?? newButton("&aДа"), buttons[1] ?? newButton("&cНет")];
    if (kind === "notice") buttons = buttons.slice(0, 1);
    if (kind === "list") buttons = [newButton("")];
    set({ kind, buttons });
  };
  return (
    <div className="grid gap-3 p-3">
      <Field label={t("dialog.kind")} hint={t(`dialog.kindHints.${dialog.kind}`)}>
        <select className={selectClass} value={dialog.kind} onChange={(e) => changeKind(e.target.value as Dialog["kind"])}>
          {DIALOG_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`dialog.kinds.${k}`)}
            </option>
          ))}
        </select>
      </Field>
      <Text label={t("dialog.title")} hint={t("dialog.textHint")} value={dialog.title} onChange={(title) => set({ title })} />
      <Text label={t("dialog.externalTitle")} hint={t("dialog.externalTitleHint")} value={dialog.externalTitle} onChange={(externalTitle) => set({ externalTitle })} />
      {(dialog.kind === "multiAction" || dialog.kind === "list") && (
        <>
          <Num label={t("dialog.columns")} value={dialog.columns} min={1} max={8} onChange={(columns) => set({ columns: Math.round(columns) })} />
          <Check
            label={t("dialog.hasExit")}
            checked={!!dialog.exit}
            onChange={(on) => (set({ exit: on ? newButton(t("dialog.back")) : null }), on && onSelect({ kind: "exit" }))}
          />
        </>
      )}
      {dialog.kind === "list" && (
        <div className="grid gap-1">
          <span className="text-xs text-muted-foreground">{t("dialog.listDialogs")}</span>
          {others.length === 0 && <span className="text-[11px] text-muted-foreground">{t("dialog.noOthers")}</span>}
          {others.map((id) => (
            <Check
              key={id}
              label={id}
              checked={dialog.dialogs.includes(id)}
              onChange={(on) => set({ dialogs: on ? [...dialog.dialogs, id] : dialog.dialogs.filter((x) => x !== id) })}
            />
          ))}
        </div>
      )}
      <div className="grid gap-1.5 border-t pt-3">
        <Check label={t("dialog.escape")} checked={dialog.canCloseWithEscape} onChange={(canCloseWithEscape) => set({ canCloseWithEscape })} />
        <Check label={t("dialog.pause")} checked={dialog.pause} onChange={(pause) => set({ pause, afterAction: pause && dialog.afterAction === "none" ? "close" : dialog.afterAction })} />
        <Field label={t("dialog.afterAction")}>
          <select className={selectClass} value={dialog.afterAction} onChange={(e) => set({ afterAction: e.target.value as Dialog["afterAction"] })}>
            {AFTER_ACTIONS.map((a) => (
              <option key={a} value={a} disabled={a === "none" && dialog.pause}>
                {t(`dialog.after.${a}`)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="grid gap-1.5 border-t pt-3">
        <Check label={t("dialog.quickAction")} checked={dialog.quickAction} onChange={(quickAction) => set({ quickAction })} />
        <Check label={t("dialog.pauseMenu")} checked={dialog.pauseMenu} onChange={(pauseMenu) => set({ pauseMenu })} />
        <span className="text-[11px] leading-snug text-muted-foreground/80">{t("dialog.openHint", { id: `${namespace}:${dialog.id}` })}</span>
      </div>
    </div>
  );
}
