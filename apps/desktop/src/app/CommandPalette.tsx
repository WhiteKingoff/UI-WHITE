import { useTranslation } from "react-i18next";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import { type Command as AppCommand, formatHotkey } from "./commands";
import { useApp } from "./store";

const GROUPS = [
  ["project", "commands.groupProject"],
  ["view", "commands.groupView"],
  ["settings", "commands.groupSettings"],
] as const;

export function CommandPalette({ commands }: { commands: AppCommand[] }) {
  const { t } = useTranslation();
  const open = useApp((s) => s.paletteOpen);
  const setOpen = useApp((s) => s.setPaletteOpen);

  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title={t("workspace.search")}
      description={t("commands.placeholder")}
      className="sm:max-w-lg"
    >
      <Command>
      <CommandInput placeholder={t("commands.placeholder")} />
      <CommandList>
        <CommandEmpty>{t("commands.empty")}</CommandEmpty>
        {GROUPS.map(([group, label]) => {
          const items = commands.filter((c) => c.group === group);
          if (items.length === 0) return null;
          return (
            <CommandGroup key={group} heading={t(label)}>
              {items.map((command) => (
                <CommandItem
                  key={command.id}
                  value={command.title}
                  onSelect={() => {
                    setOpen(false);
                    command.run();
                  }}
                >
                  {command.title}
                  {command.hotkey && <CommandShortcut>{formatHotkey(command.hotkey)}</CommandShortcut>}
                </CommandItem>
              ))}
            </CommandGroup>
          );
        })}
      </CommandList>
      </Command>
    </CommandDialog>
  );
}
