import { Percent } from "lucide-react";
import { useTranslation } from "react-i18next";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

/**
 * Values people put in menu text most often, from PlaceholderAPI's common
 * expansions (Player, Server, Vault, LuckPerms, Statistic). The server fills
 * them in per player.
 */
export const PLACEHOLDERS = [
  "%player_name%",
  "%player_displayname%",
  "%vault_eco_balance_formatted%",
  "%player_level%",
  "%player_health%",
  "%player_ping%",
  "%player_world%",
  "%server_online%",
  "%server_max_players%",
  "%luckperms_prefix%",
  "%luckperms_primary_group_name%",
  "%statistic_time_played%",
] as const;

/** Puts `text` into `value` where the caret was, or at the end. */
export function insertAt(value: string, text: string, at: number | null): string {
  const i = at === null ? value.length : Math.max(0, Math.min(at, value.length));
  return value.slice(0, i) + text + value.slice(i);
}

/** A small "%" button listing placeholders; picking one inserts it. */
export function PlaceholderButton({ onPick }: { onPick(placeholder: string): void }) {
  const { t } = useTranslation();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        title={t("menu.placeholders.button")}
        aria-label={t("menu.placeholders.button")}
        className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Percent className="size-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        {PLACEHOLDERS.map((p) => (
          <DropdownMenuItem key={p} onClick={() => onPick(p)} className="flex items-center justify-between gap-3">
            <span className="text-sm">{t(`menu.placeholders.names.${p.slice(1, -1)}`)}</span>
            <span className="truncate font-mono text-[11px] text-muted-foreground">{p}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
