import { FolderOpen, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, isDesktop, type ServerProfile } from "@/lib/ipc";
import { cn } from "@/lib/utils";

/** `https://panel.example.com/server/1a2b3c4d[/files…]` → panel and server id. */
export function parsePanelUrl(text: string): { panel: string; server: string } | null {
  try {
    const url = new URL(text.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    const match = /\/server\/([A-Za-z0-9-]{4,})/.exec(url.pathname);
    return match ? { panel: url.origin, server: match[1] } : null;
  } catch {
    return null;
  }
}

const panelUrl = (p: ServerProfile) => (p.target.kind === "pterodactyl" ? `${p.target.panel}/server/${p.target.server}` : "");

export interface SavedServer {
  profile: ServerProfile;
  /** null keeps the stored secret. */
  token: string | null;
  rconPassword: string | null;
}

/** Adds or edits a server. Secrets are never shown back: empty fields keep them. */
export function ServerForm({ initial, onSave, onDelete, onCancel }: { initial: ServerProfile | null; onSave(s: SavedServer): void; onDelete?(): void; onCancel(): void }) {
  const { t } = useTranslation();
  const [kind, setKind] = useState<ServerProfile["target"]["kind"]>(initial?.target.kind ?? "pterodactyl");
  const [name, setName] = useState(initial?.name ?? "");
  const [root, setRoot] = useState(initial?.target.kind === "folder" ? initial.target.root : "");
  const [url, setUrl] = useState(initial ? panelUrl(initial) : "");
  const [token, setToken] = useState("");
  const [useRcon, setUseRcon] = useState(!!initial?.rcon);
  const [rconHost, setRconHost] = useState(initial?.rcon?.host ?? "127.0.0.1");
  const [rconPort, setRconPort] = useState(String(initial?.rcon?.port ?? 25575));
  const [rconPassword, setRconPassword] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const parsed = parsePanelUrl(url);
  const port = Number(rconPort);
  const portOk = Number.isInteger(port) && port > 0 && port < 65536;
  const isNew = !initial;
  const valid =
    name.trim() !== "" &&
    (kind === "folder" ? root.trim() !== "" && (!useRcon || (rconHost.trim() !== "" && portOk && (rconPassword !== "" || !!initial?.rcon))) : !!parsed && (token.trim() !== "" || !isNew));

  const pick = async () => {
    const picked = await api.pickFolder(t("deploy.pickFolder"), root || undefined);
    if (picked) {
      setRoot(picked);
      if (!name.trim()) setName(picked.split(/[\\/]/).filter(Boolean).pop() ?? "");
    }
  };

  const submit = () => {
    if (!valid) return;
    const id = initial?.id ?? crypto.randomUUID();
    const target: ServerProfile["target"] = kind === "folder" ? { kind, root: root.trim() } : { kind, panel: parsed!.panel, server: parsed!.server };
    const rcon = kind === "folder" && useRcon ? { host: rconHost.trim(), port } : null;
    onSave({
      profile: { id, name: name.trim(), target, rcon },
      token: kind === "pterodactyl" ? (token.trim() ? token.trim() : null) : "",
      rconPassword: rcon ? (rconPassword ? rconPassword : null) : "",
    });
  };

  const tab = (k: typeof kind, label: string) => (
    <button
      type="button"
      aria-pressed={kind === k}
      onClick={() => setKind(k)}
      className={cn("h-7 flex-1 rounded px-2 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring", kind === k ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")}
    >
      {label}
    </button>
  );

  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="flex rounded-md bg-muted p-0.5">
        {tab("pterodactyl", t("deploy.kinds.pterodactyl"))}
        {tab("folder", t("deploy.kinds.folder"))}
      </div>
      <label className="grid gap-1">
        <span className="text-xs text-muted-foreground">{t("deploy.serverName")}</span>
        <Input className="h-8" value={name} placeholder={t("deploy.serverNamePlaceholder")} onChange={(e) => setName(e.target.value)} />
      </label>
      {kind === "pterodactyl" ? (
        <>
          <label className="grid gap-1">
            <span className="text-xs text-muted-foreground">{t("deploy.panelUrl")}</span>
            <Input className="h-8 font-mono text-xs" value={url} placeholder="https://panel.example.com/server/1a2b3c4d" onChange={(e) => setUrl(e.target.value)} />
            <span className={cn("text-[11px]", url && !parsed ? "text-destructive" : "text-muted-foreground")}>{url && !parsed ? t("deploy.panelUrlBad") : t("deploy.panelUrlHint")}</span>
          </label>
          <label className="grid gap-1">
            <span className="text-xs text-muted-foreground">{t("deploy.apiKey")}</span>
            <Input className="h-8 font-mono text-xs" type="password" autoComplete="off" value={token} placeholder={isNew ? "ptlc_…" : t("deploy.keepSecret")} onChange={(e) => setToken(e.target.value)} />
            <span className="text-[11px] leading-snug text-muted-foreground">{t("deploy.apiKeyHint")}</span>
          </label>
        </>
      ) : (
        <>
          <label className="grid gap-1">
            <span className="text-xs text-muted-foreground">{t("deploy.folder")}</span>
            <div className="flex gap-1.5">
              <Input className="h-8 font-mono text-xs" value={root} placeholder={"D:\\Servers\\survival"} onChange={(e) => setRoot(e.target.value)} />
              {isDesktop && (
                <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => void pick()}>
                  <FolderOpen data-icon="inline-start" />
                  {t("deploy.choose")}
                </Button>
              )}
            </div>
            <span className="text-[11px] text-muted-foreground">{t("deploy.folderHint")}</span>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4" checked={useRcon} onChange={(e) => setUseRcon(e.target.checked)} />
            {t("deploy.rcon")}
          </label>
          {useRcon && (
            <div className="grid gap-2 rounded-md border p-2">
              <p className="text-[11px] leading-snug text-muted-foreground">{t("deploy.rconHint")}</p>
              <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-2">
                <Input className="h-8 font-mono text-xs" value={rconHost} aria-label={t("deploy.rconHost")} onChange={(e) => setRconHost(e.target.value)} />
                <Input className={cn("h-8 font-mono text-xs", !portOk && "border-destructive")} value={rconPort} aria-label={t("deploy.rconPort")} onChange={(e) => setRconPort(e.target.value)} />
              </div>
              <Input
                className="h-8 font-mono text-xs"
                type="password"
                autoComplete="off"
                value={rconPassword}
                placeholder={initial?.rcon ? t("deploy.keepSecret") : t("deploy.rconPassword")}
                onChange={(e) => setRconPassword(e.target.value)}
              />
            </div>
          )}
        </>
      )}
      <p className="text-[11px] leading-snug text-muted-foreground">{t("deploy.secretsHint")}</p>
      <div className="flex items-center gap-2">
        {onDelete &&
          (confirmDelete ? (
            <Button type="button" variant="destructive" size="sm" onClick={onDelete}>
              {t("deploy.deleteConfirm")}
            </Button>
          ) : (
            <Button type="button" variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setConfirmDelete(true)}>
              <Trash2 data-icon="inline-start" />
              {t("deploy.deleteServer")}
            </Button>
          ))}
        <div className="flex-1" />
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          {t("newProject.cancel")}
        </Button>
        <Button type="submit" size="sm" disabled={!valid}>
          {t("deploy.saveServer")}
        </Button>
      </div>
    </form>
  );
}
