import { FolderOpen, Search } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EngineError } from "@/features/pixel/engine";
import { cn } from "@/lib/utils";
import { ItemIcon } from "./ItemIcon";
import { searchItems, shortId, useMcAssets } from "./mc";

const SHOWN = 96;

/** Button that asks for the game's jar and renders its icons. */
export function LoadMinecraft({ className }: { className?: string }) {
  const { t } = useTranslation();
  const status = useMcAssets((s) => s.status);
  const load = useMcAssets((s) => s.load);
  const input = useRef<HTMLInputElement>(null);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      await load(file);
      const { items, version } = useMcAssets.getState();
      toast.success(t("assets.loaded", { count: items.length, version: version || "?" }));
    } catch (e) {
      toast.error(t(e instanceof EngineError ? `pixel.errors.${e.key}` : "assets.failed"));
    }
  };

  return (
    <>
      <Button variant="outline" size="sm" className={className} disabled={status === "loading"} onClick={() => input.current?.click()}>
        <FolderOpen />
        {t(status === "loading" ? "assets.loading" : status === "ready" ? "assets.reload" : "assets.load")}
      </Button>
      <input
        ref={input}
        type="file"
        accept=".jar,.zip"
        hidden
        onChange={(e) => {
          void onFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </>
  );
}

/** Searchable grid of every item in the loaded game version. */
export function ItemPicker({ value, onPick }: { value: string; onPick(material: string): void }) {
  const { t } = useTranslation();
  const status = useMcAssets((s) => s.status);
  const items = useMcAssets((s) => s.items);
  const version = useMcAssets((s) => s.version);
  const [query, setQuery] = useState("");
  const found = useMemo(() => searchItems(items, query, SHOWN), [items, query]);

  if (status !== "ready") {
    return (
      <div className="grid gap-2 rounded-md border border-dashed p-3">
        <p className="text-xs leading-snug text-muted-foreground">{t("assets.hint")}</p>
        <LoadMinecraft className="justify-self-start" />
      </div>
    );
  }

  return (
    <div className="grid gap-2 rounded-md border p-2">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          autoFocus
          className="h-8 pl-7 text-xs"
          spellCheck={false}
          placeholder={t("assets.search", { count: items.length })}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && found[0]) onPick(`minecraft:${found[0].id}`);
          }}
        />
      </div>
      {found.length === 0 ? (
        <p className="px-1 py-3 text-center text-xs text-muted-foreground">{t("assets.nothing")}</p>
      ) : (
        <div className="grid max-h-56 grid-cols-[repeat(auto-fill,36px)] justify-between gap-0.5 overflow-y-auto pr-1">
          {found.map((item) => (
            <button
              key={item.id}
              type="button"
              title={`${item.name}\nminecraft:${item.id}${item.approx ? `\n${t("assets.approx")}` : ""}`}
              aria-label={item.name}
              aria-pressed={item.id === shortId(value)}
              onClick={() => onPick(`minecraft:${item.id}`)}
              className={cn(
                "grid size-9 place-items-center rounded-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
                item.id === shortId(value) && "bg-primary/20 ring-1 ring-primary",
              )}
            >
              <ItemIcon material={item.id} size={32} />
            </button>
          ))}
        </div>
      )}
      <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <span>{t("assets.version", { version: version || "?" })}</span>
        <LoadMinecraft className="h-6 px-2 text-[11px]" />
      </div>
    </div>
  );
}
