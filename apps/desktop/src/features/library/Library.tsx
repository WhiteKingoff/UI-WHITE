/**
 * The asset library: `.nxpack` files kept in the app's data folder, shared by all
 * projects. Packs are made from a project's assets and installed into another;
 * the format and the renaming on install live in crates/nx-library.
 */
import { ArrowLeft, Check, Download, FileInput, ImageOff, PackagePlus, Search, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useApp } from "@/app/store";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { MENUS_DIR, parseMenu } from "@/features/menu/model";
import { IconButton } from "@/features/pixel/controls";
import { ASSET_KINDS, type AssetKind, buildPack, EngineError, loadEngine, type PackManifest, packInfo, planInstall, spriteToPng } from "@/features/pixel/engine";
import { PALETTES_FILE } from "@/features/pixel/palettes";
import { api, errorText, type ProjectInfo } from "@/lib/ipc";
import { slugify } from "@/lib/targets";
import { cn } from "@/lib/utils";
import { useLibrary } from "./store";

const PACKS_DIR = "packs";
const SPRITE_DIRS = { texture: "sprites/textures", icon: "sprites/icons" } as const;
const stem = (file: string) => file.replace(/\.[^.]+$/, "");

interface LibraryPack {
  file: string;
  manifest: PackManifest;
  preview: string | null;
}

/** A project's assets by kind: sprite and menu names, palette ids. */
type Assets = Record<AssetKind, string[]>;

interface RawPalette {
  id: string;
  name: string;
  colors: string[];
}

async function readPalettes(project: string): Promise<RawPalette[]> {
  try {
    const raw = JSON.parse(new TextDecoder().decode(await api.readFile(project, PALETTES_FILE)));
    return Array.isArray(raw) ? (raw as RawPalette[]) : [];
  } catch {
    return [];
  }
}

async function projectAssets(project: string): Promise<Assets> {
  const names = async (dir: string, ext: string) =>
    (await api.listFiles(project, dir))
      .filter((f) => f.name.toLowerCase().endsWith(ext))
      .map((f) => stem(f.name))
      .sort((a, b) => a.localeCompare(b));
  const [texture, icon, menu, palettes] = await Promise.all([
    names(SPRITE_DIRS.texture, ".nxs"),
    names(SPRITE_DIRS.icon, ".nxs"),
    names(MENUS_DIR, ".json"),
    readPalettes(project),
  ]);
  return { texture, icon, menu, palette: palettes.map((p) => p.id) };
}

const errorMessage = (t: (key: string) => string, e: unknown) => (e instanceof EngineError ? t(`pixel.errors.${e.key}`) : errorText(e));

/** `name.nxpack`, or `name_2.nxpack`… when that file exists. */
function freeFile(base: string, taken: string[]) {
  for (let n = 1; ; n++) {
    const file = `${base}${n === 1 ? "" : `_${n}`}.nxpack`;
    if (!taken.includes(file)) return file;
  }
}

function PackCard({
  pack,
  installing,
  onInstall,
  onExport,
  onRemove,
}: {
  pack: LibraryPack;
  /** Some pack is being installed: one at a time, so a double click does not install twice. */
  installing: boolean;
  onInstall(): void;
  onExport(): void;
  onRemove(): void;
}) {
  const { t } = useTranslation();
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    if (!confirm) return;
    const timer = window.setTimeout(() => setConfirm(false), 2500);
    return () => window.clearTimeout(timer);
  }, [confirm]);
  const { manifest: m } = pack;
  const counts = ASSET_KINDS.map((kind) => [kind, m.contents.filter((c) => c.kind === kind).length] as const).filter(([, n]) => n > 0);
  return (
    <li className="flex min-w-0 flex-col overflow-hidden rounded-lg border bg-card">
      <div className="canvas-backdrop relative grid h-28 shrink-0 place-items-center border-b">
        {pack.preview ? (
          <img src={pack.preview} alt="" className="absolute inset-0 size-full object-contain p-2 [image-rendering:pixelated]" />
        ) : (
          <ImageOff className="size-6 text-muted-foreground" />
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1 p-2.5">
        <p className="truncate text-sm font-medium" title={m.name}>
          {m.name || pack.file}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {[m.author && t("library.by", { author: m.author }), m.version, m.license].filter(Boolean).join(" · ")}
        </p>
        {m.description && <p className="line-clamp-2 text-xs text-muted-foreground">{m.description}</p>}
        <p className="text-xs">{counts.map(([kind, n]) => t(`library.count.${kind}`, { n })).join(" · ")}</p>
        {m.tags.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {m.tags.map((tag) => (
              <span key={tag} className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                {tag}
              </span>
            ))}
          </div>
        )}
        <div className="mt-auto flex items-center gap-1 pt-1.5">
          <Button size="sm" className="flex-1" disabled={installing} onClick={onInstall}>
            <Download data-icon="inline-start" className={cn(installing && "animate-pulse")} />
            {t("library.install")}
          </Button>
          <IconButton title={t("library.exportPack")} onClick={onExport}>
            <PackagePlus />
          </IconButton>
          {confirm ? (
            <button
              type="button"
              className="h-7 rounded bg-destructive/20 px-1.5 text-xs font-medium text-destructive outline-none"
              onClick={() => {
                setConfirm(false);
                onRemove();
              }}
            >
              {t("library.removeConfirm")}
            </button>
          ) : (
            <IconButton title={t("library.remove")} onClick={() => setConfirm(true)}>
              <Trash2 />
            </IconButton>
          )}
        </div>
      </div>
    </li>
  );
}

/** Picks a project's assets and the pack's details, then writes the pack into the library. */
function PackForm({ project, onSave, onBack }: { project: string; onSave(file: Uint8Array, name: string): Promise<void>; onBack(): void }) {
  const { t } = useTranslation();
  const [assets, setAssets] = useState<Assets | null>(null);
  /** Background and links of every menu, to add what the chosen menus need. */
  const [menus, setMenus] = useState<Record<string, { background: string | null; opens: string[] }>>({});
  const [picked, setPicked] = useState<Record<AssetKind, Set<string>>>(() => ({ texture: new Set(), icon: new Set(), menu: new Set(), palette: new Set() }));
  const [form, setForm] = useState({ name: "", author: "", version: "1.0.0", license: "", description: "", tags: "" });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const found = await projectAssets(project);
      const parsed = await Promise.all(
        found.menu.map(async (id) => {
          try {
            const m = parseMenu(await api.readFile(project, `${MENUS_DIR}/${id}.json`), id);
            const opens = [m.onOpen, m.onClose, ...m.items.flatMap((i) => Object.values(i.actions))]
              .flat()
              .filter((a) => a.type === "openMenu" && a.value.trim())
              .map((a) => a.value.trim());
            return [id, { background: m.background ?? null, opens }] as const;
          } catch {
            return [id, { background: null, opens: [] }] as const;
          }
        }),
      );
      if (cancelled) return;
      setAssets(found);
      setMenus(Object.fromEntries(parsed));
    })();
    return () => {
      cancelled = true;
    };
  }, [project]);

  // Chosen menus bring their backgrounds along; links to menus left out are only pointed out.
  const autoTextures = useMemo(() => {
    const out = new Set<string>();
    for (const id of picked.menu) {
      const bg = menus[id]?.background;
      if (bg && assets?.texture.includes(bg) && !picked.texture.has(bg)) out.add(bg);
    }
    return [...out];
  }, [picked, menus, assets]);
  const missingLinks = useMemo(
    () => [...new Set([...picked.menu].flatMap((id) => menus[id]?.opens ?? []).filter((target) => !picked.menu.has(target)))],
    [picked, menus],
  );

  const toggle = (kind: AssetKind, name: string) =>
    setPicked((p) => {
      const next = new Set(p[kind]);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return { ...p, [kind]: next };
    });
  const all = (kind: AssetKind) =>
    setPicked((p) => ({ ...p, [kind]: p[kind].size === (assets?.[kind].length ?? 0) ? new Set() : new Set(assets?.[kind]) }));

  const total = ASSET_KINDS.reduce((n, k) => n + picked[k].size, 0);
  const valid = form.name.trim().length > 0 && total > 0;

  const save = async () => {
    setBusy(true);
    try {
      await loadEngine();
      const textures = [...picked.texture, ...autoTextures];
      const sprite = (kind: "texture" | "icon", name: string) =>
        api.readFile(project, `${SPRITE_DIRS[kind]}/${name}.nxs`).then((bytes) => ({ kind, name, bytes }));
      const palettes = await readPalettes(project);
      const encoder = new TextEncoder();
      const list = [
        ...(await Promise.all(textures.map((n) => sprite("texture", n)))),
        ...(await Promise.all([...picked.icon].map((n) => sprite("icon", n)))),
        ...(await Promise.all([...picked.menu].map(async (name) => ({ kind: "menu" as const, name, bytes: await api.readFile(project, `${MENUS_DIR}/${name}.json`) })))),
        ...palettes.filter((p) => picked.palette.has(p.id)).map((p) => ({ kind: "palette" as const, name: p.id, bytes: encoder.encode(JSON.stringify(p)) })),
      ];
      // The first texture (or icon) shows on the pack's card.
      const face = list.find((a) => a.kind === "texture") ?? list.find((a) => a.kind === "icon");
      const preview = face ? spriteToPng(face.bytes) : null;
      const tags = form.tags.split(",").map((s) => s.trim()).filter(Boolean);
      const pack = buildPack(
        { name: form.name.trim(), author: form.author.trim(), version: form.version.trim(), license: form.license.trim(), description: form.description.trim(), tags, created: Math.floor(Date.now() / 1000) },
        list,
        preview,
      );
      await onSave(pack, form.name.trim());
    } catch (e) {
      toast.error(errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  };

  const field = (key: keyof typeof form, label: string, placeholder?: string) => (
    <div className="grid gap-1">
      <Label htmlFor={`pack-${key}`} className="text-xs">
        {label}
      </Label>
      <Input id={`pack-${key}`} value={form[key]} placeholder={placeholder} maxLength={key === "name" ? 64 : 120} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </div>
  );

  return (
    <div className="grid min-h-0 grid-cols-[minmax(0,1fr)_17rem] gap-4">
      <div className="flex min-h-0 flex-col gap-2">
        <div className="flex items-center gap-2">
          <IconButton title={t("library.form.back")} onClick={onBack}>
            <ArrowLeft />
          </IconButton>
          <span className="text-sm font-medium">{t("library.form.pick")}</span>
        </div>
        <div className="grid max-h-[26rem] min-h-0 grid-cols-2 gap-3 overflow-y-auto pr-1">
          {ASSET_KINDS.map((kind) => (
            <section key={kind} className="min-w-0">
              <div className="mb-1 flex items-center justify-between">
                <span className="text-xs font-medium text-muted-foreground uppercase">{t(`library.kinds.${kind}`)}</span>
                {(assets?.[kind].length ?? 0) > 0 && (
                  <button type="button" className="text-xs text-primary outline-none hover:underline" onClick={() => all(kind)}>
                    {t("library.form.selectAll")}
                  </button>
                )}
              </div>
              {assets && assets[kind].length === 0 && <p className="text-xs text-muted-foreground">{t("library.form.none")}</p>}
              <ul className="grid gap-0.5">
                {assets?.[kind].map((name) => {
                  const auto = kind === "texture" && autoTextures.includes(name);
                  const on = picked[kind].has(name) || auto;
                  return (
                    <li key={name}>
                      <button
                        type="button"
                        aria-pressed={on}
                        disabled={auto}
                        onClick={() => toggle(kind, name)}
                        className={cn(
                          "flex h-7 w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          on ? "bg-primary/15" : "hover:bg-muted",
                          auto && "opacity-70",
                        )}
                      >
                        <span className={cn("grid size-3.5 shrink-0 place-items-center rounded-sm border", on && "border-primary bg-primary text-primary-foreground")}>
                          {on && <Check className="size-3" />}
                        </span>
                        <span className="truncate font-mono">{name}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
        {autoTextures.length > 0 && <p className="text-xs text-muted-foreground">{t("library.form.autoBackground", { list: autoTextures.join(", ") })}</p>}
        {missingLinks.length > 0 && <p className="text-xs text-amber-500">{t("library.form.missingLinks", { list: missingLinks.join(", ") })}</p>}
      </div>

      <form
        className="flex flex-col gap-2.5"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && !busy) void save();
        }}
      >
        {field("name", t("library.form.name"))}
        {field("author", t("library.form.author"))}
        <div className="grid grid-cols-2 gap-2">
          {field("version", t("library.form.version"))}
          {field("license", t("library.form.license"), t("library.form.licensePlaceholder"))}
        </div>
        {field("tags", t("library.form.tags"), "shop, dark, 1.21")}
        <div className="grid gap-1">
          <Label htmlFor="pack-description" className="text-xs">
            {t("library.form.description")}
          </Label>
          <Textarea id="pack-description" rows={3} maxLength={500} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </div>
        <Button type="submit" disabled={!valid || busy} className="mt-auto">
          {t("library.form.save")}
        </Button>
        {total === 0 && <p className="text-center text-xs text-muted-foreground">{t("library.form.nothingPicked")}</p>}
      </form>
    </div>
  );
}

export function LibraryDialog({ project }: { project: ProjectInfo }) {
  const { t } = useTranslation();
  const open = useApp((s) => s.libraryOpen);
  const setOpen = useApp((s) => s.setLibraryOpen);
  const assetsChanged = useApp((s) => s.assetsChanged);
  const [dir, setDir] = useState<string | null>(null);
  const [packs, setPacks] = useState<LibraryPack[]>([]);
  const [view, setView] = useState<"list" | "create">("list");
  const [query, setQuery] = useState("");
  const [tag, setTag] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const fail = useCallback((e: unknown) => toast.error(errorMessage(t, e)), [t]);

  const reload = useCallback(async () => {
    const root = await api.libraryDir();
    setDir(root);
    await loadEngine();
    const files = (await api.listFiles(root, PACKS_DIR)).filter((f) => f.name.toLowerCase().endsWith(".nxpack"));
    const read = await Promise.all(
      files.map(async (f) => {
        try {
          const info = packInfo(await api.readFile(root, `${PACKS_DIR}/${f.name}`));
          const preview = info.preview ? URL.createObjectURL(new Blob([info.preview.slice()], { type: "image/png" })) : null;
          return { file: f.name, manifest: info.manifest, preview };
        } catch {
          // A damaged file stays on disk but is not offered.
          return null;
        }
      }),
    );
    setPacks((old) => {
      for (const p of old) if (p.preview) URL.revokeObjectURL(p.preview);
      return read.filter((p) => p !== null);
    });
    // The shelf shows the same packs.
    if (useLibrary.getState().loaded) void useLibrary.getState().reload();
  }, []);

  useEffect(() => {
    if (!open) return;
    setView("list");
    reload().catch(fail);
  }, [open, reload, fail]);

  const tags = useMemo(() => [...new Set(packs.flatMap((p) => p.manifest.tags))].sort(), [packs]);
  const shown = packs.filter((p) => {
    const m = p.manifest;
    const q = query.trim().toLowerCase();
    const text = [m.name, m.author, m.description, ...m.tags].join(" ").toLowerCase();
    return (!q || text.includes(q)) && (!tag || m.tags.includes(tag));
  });

  const write = async (bytes: Uint8Array, base: string) => {
    if (!dir) return;
    const taken = (await api.listFiles(dir, PACKS_DIR)).map((f) => f.name);
    await api.writeFile(dir, `${PACKS_DIR}/${freeFile(slugify(base, "pack"), taken)}`, bytes);
  };

  const [installing, setInstalling] = useState<string | null>(null);
  const install = async (pack: LibraryPack) => {
    if (!dir || installing) return;
    setInstalling(pack.file);
    try {
      await loadEngine();
      const bytes = await api.readFile(dir, `${PACKS_DIR}/${pack.file}`);
      const plan = planInstall(bytes, await projectAssets(project.path));
      for (const f of plan.files) await api.writeFile(project.path, f.path, f.bytes);
      if (plan.palettes.length > 0) {
        const merged = [...(await readPalettes(project.path)), ...plan.palettes];
        await api.writeFile(project.path, PALETTES_FILE, new TextEncoder().encode(`${JSON.stringify(merged, null, 2)}\n`));
      }
      assetsChanged();
      const count = plan.files.length + plan.palettes.length;
      toast.success(t("library.installed", { name: pack.manifest.name, count }), {
        description: plan.renamed.length > 0 ? t("library.renamedNote", { list: plan.renamed.map((r) => `${r.from} → ${r.to}`).join(", ") }) : undefined,
      });
    } catch (e) {
      fail(e);
    } finally {
      setInstalling(null);
    }
  };

  const importFiles = async (files: File[]) => {
    try {
      await loadEngine();
      let count = 0;
      for (const file of files) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        packInfo(bytes); // throws when it is not a pack
        await write(bytes, stem(file.name));
        count++;
      }
      await reload();
      toast.success(t("library.imported", { count }));
    } catch (e) {
      fail(e);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{t("library.title")}</DialogTitle>
          <DialogDescription>{t("library.hint")}</DialogDescription>
        </DialogHeader>

        {view === "create" ? (
          <PackForm
            project={project.path}
            onBack={() => setView("list")}
            onSave={async (bytes, name) => {
              await write(bytes, name);
              await reload();
              setView("list");
              toast.success(t("library.saved", { name }));
            }}
          />
        ) : (
          <div className="flex min-h-0 flex-col gap-3">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input value={query} placeholder={t("library.search")} className="pl-8" onChange={(e) => setQuery(e.target.value)} />
              </div>
              <Button variant="outline" onClick={() => fileInput.current?.click()}>
                <FileInput data-icon="inline-start" />
                {t("library.importPack")}
              </Button>
              <Button onClick={() => setView("create")}>
                <PackagePlus data-icon="inline-start" />
                {t("library.create")}
              </Button>
            </div>
            {tags.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {[null, ...tags].map((tg) => (
                  <button
                    key={tg ?? ""}
                    type="button"
                    aria-pressed={tag === tg}
                    onClick={() => setTag(tg)}
                    className={cn(
                      "h-6 rounded-md border px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      tag === tg ? "border-primary bg-primary/15" : "text-muted-foreground hover:bg-muted",
                    )}
                  >
                    {tg ?? t("library.allTags")}
                  </button>
                ))}
              </div>
            )}
            {packs.length === 0 ? (
              <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">{t("library.empty")}</p>
            ) : shown.length === 0 ? (
              <p className="p-8 text-center text-sm text-muted-foreground">{t("library.nothingFound")}</p>
            ) : (
              <ul className="grid max-h-[28rem] grid-cols-3 gap-3 overflow-y-auto pr-1">
                {shown.map((pack) => (
                  <PackCard
                    key={pack.file}
                    pack={pack}
                    installing={installing !== null}
                    onInstall={() => void install(pack)}
                    onExport={() =>
                      void (async () => {
                        if (!dir) return;
                        const path = await api.exportFile(pack.file, await api.readFile(dir, `${PACKS_DIR}/${pack.file}`));
                        if (path) toast.success(t("pixel.exported", { path }));
                      })().catch(fail)
                    }
                    onRemove={() =>
                      void (async () => {
                        if (!dir) return;
                        await api.deleteFile(dir, `${PACKS_DIR}/${pack.file}`);
                        await reload();
                      })().catch(fail)
                    }
                  />
                ))}
              </ul>
            )}
          </div>
        )}
        <input
          ref={fileInput}
          type="file"
          accept=".nxpack"
          multiple
          hidden
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = "";
            void importFiles(files);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
