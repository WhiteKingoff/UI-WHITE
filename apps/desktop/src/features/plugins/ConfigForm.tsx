import { ChevronRight, Code2, ExternalLink, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { selectClass } from "@/components/form-fields";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { McText } from "@/features/menu/mctext";
import type { ConfigEntry } from "@/features/pixel/engine";
import { cn } from "@/lib/utils";
import { coveredPaths, type Field, pick, type Schema } from "./model";

type Scalar = boolean | number | string | string[] | null;
type Kind = "bool" | "int" | "float" | "string" | "text" | "list" | "enum";

/** One editor for one value. Keeps what is being typed until it is valid. */
function ValueInput({
  kind,
  value,
  min,
  max,
  step,
  options,
  lang,
  onChange,
}: {
  kind: Kind;
  value: Scalar;
  min?: number;
  max?: number;
  step?: number;
  options?: Field["options"];
  lang: string;
  onChange(v: Scalar): void;
}) {
  const shown = Array.isArray(value) ? value.join("\n") : value === null ? "" : String(value);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);

  if (kind === "bool") return <input type="checkbox" className="size-4" checked={value === true} onChange={(e) => onChange(e.target.checked)} />;
  if (kind === "enum") {
    const opts = options ?? [];
    return (
      <select className={selectClass} value={shown} onChange={(e) => onChange(e.target.value)}>
        {!opts.some((o) => o.value === shown) && <option value={shown}>{shown || "—"}</option>}
        {opts.map((o) => (
          <option key={o.value} value={o.value}>
            {pick(o.label, lang)}
          </option>
        ))}
      </select>
    );
  }
  if (kind === "int" || kind === "float") {
    const bad = text.trim() === "" || !Number.isFinite(Number(text)) || (kind === "int" && !Number.isInteger(Number(text))) || (min !== undefined && Number(text) < min) || (max !== undefined && Number(text) > max);
    return (
      <Input
        type="number"
        className={cn("h-8 w-32", bad && "border-destructive")}
        value={text}
        min={min}
        max={max}
        step={step ?? (kind === "int" ? 1 : 0.1)}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value);
          const ok = e.target.value.trim() !== "" && Number.isFinite(n) && (kind !== "int" || Number.isInteger(n)) && (min === undefined || n >= min) && (max === undefined || n <= max);
          if (ok) onChange(n);
        }}
      />
    );
  }
  if (kind === "list")
    return (
      <Textarea
        rows={Math.min(8, Math.max(2, text.split("\n").length))}
        className="min-h-0 font-mono text-xs"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          // Every line is an item, blank ones too: a blank line is how tab headers get spacing.
          onChange(e.target.value === "" ? [] : e.target.value.split("\n"));
        }}
      />
    );
  return (
    <div className="grid gap-1">
      <Input
        className="h-8 font-mono text-xs"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          onChange(e.target.value);
        }}
      />
      {kind === "text" && /[&§]/.test(text) && (
        <span className="truncate rounded bg-zinc-900 px-2 py-0.5 text-xs">
          <McText text={text} fallback="#FFFFFF" />
        </span>
      )}
    </div>
  );
}

const entryKind = (e: ConfigEntry): Kind => (e.kind === "bool" || e.kind === "int" || e.kind === "float" || e.kind === "list" ? e.kind : "string");

function SchemaField({ field, entry, lang, onSet, onJump }: { field: Field; entry: ConfigEntry | undefined; lang: string; onSet(path: string[], v: Scalar): void; onJump(line: number): void }) {
  const { t } = useTranslation();
  const missing = !entry;
  const locked = entry && (entry.kind === "raw" || entry.kind === "map");
  const value: Scalar = entry && !locked ? entry.value : (field.default ?? (field.type === "bool" ? false : field.type === "list" ? [] : ""));
  const inline = field.type === "bool";
  return (
    <div className={cn("grid gap-1 py-2", inline ? "grid-cols-[1fr_auto] items-center" : "")}>
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-sm">{pick(field.label, lang)}</span>
          {field.unit && <span className="text-xs text-muted-foreground">{pick(field.unit, lang)}</span>}
          {missing && <span className="rounded bg-muted px-1 text-[10px] text-muted-foreground">{t("plugins.notInFile")}</span>}
        </div>
        <span className="font-mono text-[10px] text-muted-foreground/70">{field.path}</span>
        {field.hint && <p className="text-xs leading-snug text-muted-foreground">{pick(field.hint, lang)}</p>}
      </div>
      {locked ? (
        <Button variant="outline" size="sm" className="h-7 justify-self-start" onClick={() => onJump(entry.line)}>
          <Code2 data-icon="inline-start" />
          {t("plugins.editInYaml")}
        </Button>
      ) : (
        <ValueInput
          kind={field.type}
          value={value}
          min={field.min}
          max={field.max}
          step={field.step}
          options={field.options}
          lang={lang}
          onChange={(v) => onSet(field.path.split("."), v)}
        />
      )}
    </div>
  );
}

function OtherRow({ entry, onSet, onJump }: { entry: ConfigEntry; onSet(path: string[], v: Scalar): void; onJump(line: number): void }) {
  const { t } = useTranslation();
  const depth = entry.path.length - 1;
  const pad = { paddingLeft: depth * 14 };
  const comment = entry.comment && (
    <p className="line-clamp-3 text-[11px] leading-snug whitespace-pre-line text-muted-foreground" title={entry.comment}>
      {entry.comment}
    </p>
  );
  if (entry.kind === "map")
    return (
      <div className="pt-3 pb-1" style={pad}>
        <span className="flex items-center gap-1 font-mono text-xs font-medium">
          <ChevronRight className="size-3 text-muted-foreground" />
          {entry.path[entry.path.length - 1]}
        </span>
        {comment}
      </div>
    );
  const kind = entryKind(entry);
  return (
    <div className={cn("grid gap-1 py-1.5", kind === "bool" && "grid-cols-[1fr_auto] items-center")} style={pad}>
      <div className="min-w-0">
        <span className="font-mono text-xs break-all">{entry.path[entry.path.length - 1]}</span>
        {comment}
      </div>
      {entry.kind === "raw" ? (
        <Button variant="ghost" size="sm" className="h-7 justify-self-start text-muted-foreground" onClick={() => onJump(entry.line)}>
          <Code2 data-icon="inline-start" />
          {t("plugins.editInYaml")}
        </Button>
      ) : (
        <ValueInput kind={kind} value={entry.value} lang="" onChange={(v) => onSet(entry.path, v)} />
      )}
    </div>
  );
}

export function ConfigForm({
  entries,
  schema,
  menus,
  onSet,
  onRegister,
  onJump,
}: {
  entries: ConfigEntry[];
  schema: Schema | null;
  /** Ids of the project's menus, for DeluxeMenus' `gui_menus`. */
  menus: string[];
  onSet(path: string[], v: Scalar): void;
  onRegister(ids: string[]): void;
  onJump(line: number): void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [query, setQuery] = useState("");
  const [showOther, setShowOther] = useState(!schema);
  const byPath = useMemo(() => new Map(entries.map((e) => [e.path.join("."), e])), [entries]);
  const covered = useMemo(() => coveredPaths(schema), [schema]);
  const others = useMemo(() => {
    const rest = entries.filter((e) => !covered.has(e.path.join(".")) && !(schema?.registersMenus && e.path[0] === "gui_menus"));
    const q = query.trim().toLowerCase();
    if (!q) return rest;
    return rest.filter((e) => e.path.join(".").toLowerCase().includes(q) || e.comment.toLowerCase().includes(q) || (typeof e.value === "string" && e.value.toLowerCase().includes(q)));
  }, [entries, covered, schema, query]);
  const otherCount = useMemo(() => entries.filter((e) => e.kind !== "map" && !covered.has(e.path.join("."))).length, [entries, covered]);
  const registered = schema?.registersMenus ? menus.filter((id) => byPath.has(`gui_menus.${id}`)) : [];
  const unregistered = schema?.registersMenus ? menus.filter((id) => !byPath.has(`gui_menus.${id}`)) : [];

  return (
    <div className="mx-auto grid w-full max-w-3xl gap-4 p-4">
      {schema && (
        <div className="rounded-lg border bg-card/60 p-3">
          <p className="text-sm">{pick(schema.about, lang)}</p>
          {schema.docs && (
            <a href={schema.docs} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs text-primary hover:underline">
              <ExternalLink className="size-3" />
              {t("plugins.docs")}
            </a>
          )}
        </div>
      )}
      {schema?.registersMenus && (
        <section className="rounded-lg border p-3">
          <h3 className="text-sm font-medium">{t("plugins.menusTitle")}</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">{t("plugins.menusHint")}</p>
          {menus.length === 0 ? (
            <p className="mt-2 text-xs text-muted-foreground">{t("plugins.noMenus")}</p>
          ) : (
            <div className="mt-2 flex flex-wrap items-center gap-1">
              {registered.map((id) => (
                <span key={id} className="rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[11px]">
                  ✓ {id}
                </span>
              ))}
              {unregistered.map((id) => (
                <span key={id} className="rounded border border-dashed px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                  {id}
                </span>
              ))}
              {unregistered.length > 0 && (
                <Button size="sm" className="ml-1 h-7" onClick={() => onRegister(unregistered)}>
                  {t("plugins.register", { count: unregistered.length })}
                </Button>
              )}
            </div>
          )}
        </section>
      )}
      {schema?.sections.map((section) => (
        <section key={section.title.en} className="rounded-lg border px-3 py-1">
          <h3 className="pt-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">{pick(section.title, lang)}</h3>
          <div className="divide-y">
            {section.fields.map((f) => (
              <SchemaField key={f.path} field={f} entry={byPath.get(f.path)} lang={lang} onSet={onSet} onJump={onJump} />
            ))}
          </div>
        </section>
      ))}
      {otherCount > 0 && (
        <section className="rounded-lg border px-3 py-2">
          <button type="button" className="flex w-full items-center gap-1 text-left text-sm font-medium" onClick={() => setShowOther((s) => !s)}>
            <ChevronRight className={cn("size-4 transition-transform", showOther && "rotate-90")} />
            {schema ? t("plugins.other", { count: otherCount }) : t("plugins.all", { count: otherCount })}
          </button>
          {showOther && (
            <>
              <p className="mt-1 text-xs text-muted-foreground">{t("plugins.otherHint")}</p>
              <div className="relative mt-2">
                <Search className="pointer-events-none absolute top-2 left-2 size-4 text-muted-foreground" />
                <Input className="h-8 pl-8" placeholder={t("plugins.search")} value={query} onChange={(e) => setQuery(e.target.value)} />
              </div>
              <div className="mt-1">
                {others.map((e) => (
                  <OtherRow key={e.path.join(".")} entry={e} onSet={onSet} onJump={onJump} />
                ))}
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
