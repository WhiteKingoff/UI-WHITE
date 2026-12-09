/** Mirrors crates/nx-ir/src/dialog.rs: the Minecraft 1.21.6+ dialog stored in `dialogs/<id>.json`. */

export const DIALOGS_DIR = "dialogs";

export const DIALOG_KINDS = ["notice", "confirmation", "multiAction", "list"] as const;
export type DialogKind = (typeof DIALOG_KINDS)[number];
export const AFTER_ACTIONS = ["close", "none", "waitForResponse"] as const;
export type AfterAction = (typeof AFTER_ACTIONS)[number];
export const INPUT_KINDS = ["text", "toggle", "choice", "range"] as const;
export type InputKind = (typeof INPUT_KINDS)[number];
export const ACTION_KINDS = ["none", "command", "suggest", "url", "copy", "dialog"] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];

export interface BodyPart {
  kind: "text" | "item";
  text: string;
  width: number;
  material: string;
  count: number;
}

export interface Choice {
  id: string;
  display: string;
  initial: boolean;
}

export interface Input {
  kind: InputKind;
  key: string;
  label: string;
  labelVisible: boolean;
  width: number;
  initial: string;
  maxLength: number;
  lines: number;
  onTrue: string;
  onFalse: string;
  options: Choice[];
  start: number;
  end: number;
  step: number;
}

export interface Button {
  label: string;
  tooltip: string;
  width: number;
  action: ActionKind;
  value: string;
}

export interface Dialog {
  schemaVersion: 1;
  id: string;
  kind: DialogKind;
  title: string;
  externalTitle: string;
  body: BodyPart[];
  inputs: Input[];
  buttons: Button[];
  exit: Button | null;
  columns: number;
  dialogs: string[];
  canCloseWithEscape: boolean;
  pause: boolean;
  afterAction: AfterAction;
  quickAction: boolean;
  pauseMenu: boolean;
}

export const newBody = (kind: BodyPart["kind"] = "text"): BodyPart => ({
  kind,
  text: kind === "text" ? "&7Текст сообщения" : "",
  width: 200,
  material: "minecraft:diamond",
  count: 1,
});

export function newInput(dialog: Dialog, kind: InputKind): Input {
  let n = dialog.inputs.length + 1;
  while (dialog.inputs.some((i) => i.key === `${kind}${n}`)) n++;
  return {
    kind,
    key: `${kind}${n}`,
    label: "",
    labelVisible: true,
    width: 200,
    initial: kind === "range" ? "5" : "",
    maxLength: 32,
    lines: 1,
    onTrue: "true",
    onFalse: "false",
    options: kind === "choice" ? [{ id: "a", display: "A", initial: true }, { id: "b", display: "B", initial: false }] : [],
    start: 0,
    end: 10,
    step: 1,
  };
}

export const newButton = (label = "Кнопка"): Button => ({ label, tooltip: "", width: 150, action: "none", value: "" });

export function newDialog(id: string, kind: DialogKind = "notice"): Dialog {
  return {
    schemaVersion: 1,
    id,
    kind,
    title: "&lЗаголовок",
    externalTitle: "",
    body: [newBody()],
    inputs: [],
    buttons: kind === "confirmation" ? [newButton("&aДа"), newButton("&cНет")] : [newButton("Ок")],
    exit: null,
    columns: 2,
    dialogs: [],
    canCloseWithEscape: true,
    pause: true,
    afterAction: "close",
    quickAction: false,
    pauseMenu: false,
  };
}

export function normalizeDialog(raw: Partial<Dialog>, id: string): Dialog {
  const base = newDialog(id);
  const input = (i: Partial<Input>) => ({ ...newInput({ ...base, inputs: [] }, i.kind ?? "text"), options: [], ...i });
  return {
    ...base,
    ...raw,
    id,
    schemaVersion: 1,
    body: (raw.body ?? base.body).map((b) => ({ ...newBody(b.kind), ...b })),
    inputs: (raw.inputs ?? []).map(input),
    buttons: (raw.buttons ?? base.buttons).map((b) => ({ ...newButton(), ...b })),
    exit: raw.exit ? { ...newButton(), ...raw.exit } : null,
  };
}

export const parseDialog = (bytes: Uint8Array, id: string) => normalizeDialog(JSON.parse(new TextDecoder().decode(bytes)) as Partial<Dialog>, id);
export const serializeDialog = (d: Dialog) => new TextEncoder().encode(`${JSON.stringify(d, null, 2)}\n`);

/** The `$(key)` names a command uses. */
export const macros = (command: string) => [...command.matchAll(/\$\(([^)]*)\)/g)].map((m) => m[1]);

/** Which part of the dialog is selected for the inspector. */
export type Part = { kind: "body" | "input" | "button"; index: number } | { kind: "exit" } | null;
