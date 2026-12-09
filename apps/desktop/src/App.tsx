import { MotionConfig } from "motion/react";
import { CommandPalette } from "@/app/CommandPalette";
import { useCommands, useHotkeys } from "@/app/commands";
import { useApp } from "@/app/store";
import { useResolvedTheme } from "@/app/theme";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { NewProjectDialog } from "@/features/start/NewProjectDialog";
import { StartScreen } from "@/features/start/StartScreen";
import { Workspace } from "@/features/workspace/Workspace";

export default function App() {
  const project = useApp((s) => s.project);
  const theme = useResolvedTheme();
  const commands = useCommands();
  useHotkeys(commands);

  return (
    // Respect the OS "reduce motion" setting everywhere.
    <MotionConfig reducedMotion="user">
      <TooltipProvider>
        {project ? <Workspace project={project} /> : <StartScreen />}
        <NewProjectDialog />
        <CommandPalette commands={commands} />
        <Toaster theme={theme} position="bottom-right" />
      </TooltipProvider>
    </MotionConfig>
  );
}
