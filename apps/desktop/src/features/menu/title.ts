import { type Delivery, EXPORT_TARGET, type ExportResult, exportMenus, loadEngine } from "@/features/pixel/engine";
import { api, type ProjectInfo } from "@/lib/ipc";
import { type Menu, MENUS_DIR, parseMenu } from "./model";
import { loadSymbols } from "./symbols";

/**
 * Exports the project as saved on disk: every menu, the textures behind them
 * and every icon as a chat symbol.
 */
export async function exportProject(project: ProjectInfo, delivery: Delivery): Promise<{ menus: Menu[]; result: ExportResult }> {
  await loadEngine();
  // Same order as the menu list: it decides which character each background gets.
  const ids = (await api.listFiles(project.path, MENUS_DIR).catch(() => []))
    .filter((f) => f.name.endsWith(".json"))
    .map((f) => f.name.replace(/\.json$/, ""))
    .sort();
  const menus = await Promise.all(ids.map(async (id) => parseMenu(await api.readFile(project.path, `${MENUS_DIR}/${id}.json`), id)));
  const names = [...new Set(menus.map((m) => m.background).filter((n): n is string => !!n))];
  // A texture that no longer exists is simply not passed; the exporter reports it.
  const loaded = await Promise.all(
    names.map((name) =>
      api.readFile(project.path, `sprites/textures/${name}.nxs`).then(
        (nxs) => ({ name, nxs }),
        () => null,
      ),
    ),
  );
  const { name, namespace, mcVersion, codepointStart } = project.manifest;
  const result = exportMenus(
    EXPORT_TARGET.deluxemenus,
    delivery,
    { name, namespace, mcVersion, codepointStart },
    menus,
    loaded.filter((t) => t !== null),
    await loadSymbols(project),
  );
  return { menus, result };
}

/**
 * The ready-to-paste title of the first menu that uses `texture` as its
 * background, or `null` when no menu does. It is the same title the export
 * writes, so it works with the exported resource pack. The title is `null`
 * when the export leaves the background out (an empty or oversized texture).
 */
export async function titleForTexture(project: ProjectInfo, texture: string): Promise<{ menu: string; title: string | null } | null> {
  const { menus, result } = await exportProject(project, "vanilla");
  const user = menus.find((m) => m.background === texture);
  return user ? { menu: user.id, title: result.titles[user.id] ?? null } : null;
}
