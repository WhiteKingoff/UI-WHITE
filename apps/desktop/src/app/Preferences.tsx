import { Monitor, Moon, Sun } from "lucide-react";
import { ThemeTogglerButton, ThemeTogglerButtonIcon } from "@/components/animate-ui/buttons/theme-toggler";
import { Button } from "@/components/ui/button";
import { useApp } from "./store";
import { useResolvedTheme } from "./theme";

/** Language + theme switches shown in the corner of every screen. */
export function Preferences() {
  const theme = useApp((s) => s.theme);
  const setTheme = useApp((s) => s.setTheme);
  const locale = useApp((s) => s.locale);
  const setLocale = useApp((s) => s.setLocale);
  const resolved = useResolvedTheme();

  return (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        size="sm"
        className="w-9 font-mono text-xs uppercase"
        aria-label="Language"
        onClick={() => setLocale(locale === "ru" ? "en" : "ru")}
      >
        {locale}
      </Button>
      <ThemeTogglerButton
        theme={theme}
        resolvedTheme={resolved}
        setTheme={setTheme}
        variant="ghost"
        size="sm"
        aria-label="Theme"
      >
        <ThemeTogglerButtonIcon light={<Sun />} dark={<Moon />} system={<Monitor />} />
      </ThemeTogglerButton>
    </div>
  );
}
