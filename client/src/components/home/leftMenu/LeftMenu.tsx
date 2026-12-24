import { FileIcon } from "../../../assets/icons/leftMenuIcons/FileIcon";
import { GraphIcon } from "../../../assets/icons/leftMenuIcons/GraphIcon";
import { DebugIcon } from "../../../assets/icons/leftMenuIcons/DebugIcon";
import { COLORS } from "../../../constants/colors/colors";
import { useAppSelector } from "../../../hooks/redux/useRedux";
import { selectAgentStatus } from "../../../redux/debugSlice/DebugSlice";
import styles from "./LeftMenu.module.css";

export type LeftMenuMode = "files" | "graph" | "debug";

interface LeftMenuProps {
  mode: LeftMenuMode;
  onModeChange: (mode: LeftMenuMode) => void;
}

export const LeftMenu = ({ mode, onModeChange }: LeftMenuProps) => {
  const agentStatus = useAppSelector(selectAgentStatus);

  return (
    <nav
      className={styles.container}
      aria-label="Primary Workspace Navigation"
    >
      <button
        type="button"
        className={`${styles.iconContainer} ${mode === "files" ? styles.iconActive : ""}`}
        onClick={() => onModeChange("files")}
        title="Files"
        aria-label="Files"
        aria-pressed={mode === "files"}
        data-testid="left-menu-files"
      >
        <FileIcon color={COLORS.iconActiveColor} /><span>Files</span>
      </button>

      <button
        type="button"
        className={`${styles.iconContainer} ${mode === "graph" ? styles.iconActive : ""}`}
        onClick={() => onModeChange("graph")}
        title="Project Graph"
        aria-label="Project Graph"
        aria-pressed={mode === "graph"}
        data-testid="left-menu-graph"
      >
        <GraphIcon color={COLORS.iconActiveColor} size="20px" /><span>Graph</span>
      </button>

      <button
        type="button"
        className={`${styles.iconContainer} ${mode === "debug" ? styles.iconActive : ""}`}
        onClick={() => onModeChange("debug")}
        title="Debug"
        aria-label="Debug"
        aria-pressed={mode === "debug"}
        data-testid="left-menu-debug"
        data-agent-status={agentStatus}
      >
        <DebugIcon color={COLORS.iconActiveColor} size="20px" /><span>Debug</span>
      </button>
      <a className={styles.iconContainer} href="/social-preview" aria-label="Social Preview Checker" title="Social Preview Checker">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={COLORS.iconActiveColor} strokeWidth="1.7">
          <circle cx="6" cy="12" r="3"/><circle cx="18" cy="5" r="3"/><circle cx="18" cy="19" r="3"/>
          <path d="M8.6 10.5l6.8-4M8.6 13.5l6.8 4"/>
        </svg><span>Preview</span>
      </a>
    </nav>
  );
};
