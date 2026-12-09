import { EXPORT_TARGET, exportMenus, loadEngine } from "@/features/pixel/engine";
import { api, type ProjectInfo } from "@/lib/ipc";
import { MENUS_DIR, parseMenu } from "./model";

/**
 * The ready-to-paste title of the first menu that uses `texture` as its
 * background, or `null` when no menu does. It is the same title the export
 * writes, so it works with the exported resource pack. The title is `null`
 * when the export leaves the background out (an empty or oversized texture).
 */
export async function titleForTexture(project: ProjectInfo, texture: string): Promise<{ menu: string; title: string | null } | null> {
  await loadEngine();
  // Same order as the menu list: it decides which character each background gets.
  const ids = (await api.listFiles(project.path, MENUS_DIR).catch(() => []))
    .filter((f) => f.name.endsWith(".json"))
    .map((f) => f.name.replace(/\.json$/, ""))
    .sort();
  const menus = await Promise.all(ids.map(async (id) => parseMenu(await api.readFile(project.path, `${MENUS_DIR}/${id}.json`), id)));
  const user = menus.find((m) => m.background === texture);
  if (!user) return null;

  const names = [...new Set(menus.map((m) => m.background).filter((n): n is string => !!n))];
  const loaded = await Promise.all(
    names.map((name) =>
      api.readFile(project.path, `sprites/textures/${name}.nxs`).then(
        (nxs) => ({ name, nxs }),
        () => null,
      ),
    ),
  );
  const { name, namespace, mcVersion, codepointStart } = project.manifest;
  const result = exportMenus(EXPORT_TARGET.deluxemenus, "vanilla", { name, namespace, mcVersion, codepointStart }, menus, loaded.filter((t) => t !== null));
  return { menu: user.id, title: result.titles[user.id] ?? null };
}
