import { cn } from "@/lib/utils";
import { shortId, useMcAssets } from "./mc";

/** Whether the game's icon for this material is available. */
export function useHasIcon(material: string): boolean {
  return useMcAssets((s) => s.index.has(shortId(material)));
}

/**
 * The game's inventory icon for an item, or nothing when Minecraft's assets are
 * not loaded or do not have it. `size` is in CSS pixels.
 */
export function ItemIcon({ material, size, className }: { material: string; size: number; className?: string }) {
  const position = useMcAssets((s) => s.index.get(shortId(material)));
  const sheet = useMcAssets((s) => s.sheet);
  const columns = useMcAssets((s) => s.columns);
  if (position === undefined || !sheet) return null;
  return (
    <span
      aria-hidden
      className={cn("pixelated inline-block shrink-0", className)}
      style={{
        width: size,
        height: size,
        backgroundImage: `url(${sheet})`,
        backgroundSize: `${columns * size}px auto`,
        backgroundPosition: `-${(position % columns) * size}px -${Math.floor(position / columns) * size}px`,
      }}
    />
  );
}
