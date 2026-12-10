import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useApp } from "@/app/store";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, errorText, isDesktop } from "@/lib/ipc";
import { isValidNamespace, MC_VERSIONS, slugify, TARGETS } from "@/lib/targets";
import { cn } from "@/lib/utils";

function Chip({ active, onClick, children }: { active: boolean; onClick(): void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
        active
          ? "border-primary bg-primary/15 text-foreground"
          : "border-border text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

export function NewProjectDialog() {
  const { t } = useTranslation();
  const open = useApp((s) => s.newProjectOpen);
  const setOpen = useApp((s) => s.setNewProjectOpen);
  const setProject = useApp((s) => s.setProject);
  const intent = useApp((s) => s.startIntent);

  const [name, setName] = useState("");
  // null = follow the name; a string = the user typed their own namespace.
  const [customNamespace, setCustomNamespace] = useState<string | null>(null);
  const [mcVersion, setMcVersion] = useState(MC_VERSIONS[0]);
  const [targets, setTargets] = useState<string[]>(["deluxemenus"]);
  const [parentDir, setParentDir] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName("");
    setCustomNamespace(null);
    setBusy(false);
    if (!parentDir) api.defaultProjectsDir().then(setParentDir, () => {});
    // Reset only when the dialog opens; the chosen folder is kept between uses.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const namespace = customNamespace ?? slugify(name);
  const namespaceOk = isValidNamespace(namespace);
  const canCreate = name.trim() !== "" && namespaceOk && parentDir !== "" && !busy;

  const toggleTarget = (id: string) =>
    setTargets((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));

  const browse = async () => {
    const dir = await api.pickFolder(t("newProject.location"), parentDir || undefined);
    if (dir) setParentDir(dir);
  };

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canCreate) return;
    setBusy(true);
    try {
      const info = await api.createProject(parentDir, { name, namespace, mcVersion, targets });
      setOpen(false);
      setProject(info);
      // A quick start lands in its editor with the matching presets open.
      const app = useApp.getState();
      if (app.startIntent) {
        app.setMode(app.startIntent.mode);
        app.openPresets(app.startIntent.category);
      }
      useApp.setState({ startIntent: null });
    } catch (err) {
      toast.error(errorText(err));
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) useApp.setState({ startIntent: null });
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={create} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{t("newProject.title")}</DialogTitle>
            <DialogDescription>{t("newProject.description")}</DialogDescription>
          </DialogHeader>
          {intent && (
            <p className="-mt-1 rounded-md bg-primary/10 px-3 py-2 text-xs text-foreground">
              {t("newProject.thenPresets", { what: t(`start.quick.${intent.category}.title`) })}
            </p>
          )}

          <div className="grid gap-1.5">
            <Label htmlFor="np-name">{t("newProject.name")}</Label>
            <Input
              id="np-name"
              autoFocus
              value={name}
              maxLength={80}
              placeholder={t("newProject.namePlaceholder")}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="np-namespace">{t("newProject.namespace")}</Label>
            <Input
              id="np-namespace"
              value={namespace}
              spellCheck={false}
              aria-invalid={!namespaceOk}
              className="font-mono"
              onChange={(e) => setCustomNamespace(e.target.value)}
            />
            <p className={cn("text-xs", namespaceOk ? "text-muted-foreground" : "text-destructive")}>
              {namespaceOk ? t("newProject.namespaceHint") : t("newProject.namespaceError")}
            </p>
          </div>

          <div className="grid gap-1.5">
            <Label>{t("newProject.mcVersion")}</Label>
            <div className="flex flex-wrap gap-1.5">
              {MC_VERSIONS.map((v) => (
                <Chip key={v} active={v === mcVersion} onClick={() => setMcVersion(v)}>
                  <span className="font-mono">{v}</span>
                </Chip>
              ))}
            </div>
          </div>

          <div className="grid gap-1.5">
            <Label>{t("newProject.targets")}</Label>
            <div className="flex flex-wrap gap-1.5">
              {TARGETS.map((target) => (
                <Chip key={target.id} active={targets.includes(target.id)} onClick={() => toggleTarget(target.id)}>
                  {target.name}
                </Chip>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{t("newProject.targetsHint")}</p>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="np-location">{t("newProject.location")}</Label>
            <div className="flex gap-2">
              <Input
                id="np-location"
                value={parentDir}
                spellCheck={false}
                className="font-mono text-xs"
                onChange={(e) => setParentDir(e.target.value)}
              />
              {isDesktop && (
                <Button type="button" variant="outline" onClick={() => void browse()}>
                  {t("newProject.browse")}
                </Button>
              )}
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => (setOpen(false), useApp.setState({ startIntent: null }))}>
              {t("newProject.cancel")}
            </Button>
            <Button type="submit" disabled={!canCreate}>
              {t("newProject.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
