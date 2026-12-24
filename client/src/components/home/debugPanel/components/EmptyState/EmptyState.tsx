import styles from "./EmptyState.module.css";

export const EmptyState = ({ status, connected, filtered }: {status: string; connected: boolean; filtered: boolean}) => (
  <div className={styles.emptyState}>
    <svg
      width="48"
      height="48"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={styles.emptyIcon}
    >
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <line x1="3" y1="9" x2="21" y2="9" />
      <line x1="9" y1="21" x2="9" y2="9" />
    </svg>
    <p className={styles.emptyTitle}>{filtered ? "No matching activity" : connected ? "Waiting for activity" : status}</p>
    <p className={styles.emptySubtitle}>
      {filtered ? "Try another search or change your filters."
        : connected ? "Use the connected app to see requests and console messages."
        : status === "No agent" ? "Choose Add Agent to start inspecting this project."
        : status === "Agent error" ? "Check the installation error and retry Add Agent."
        : "Start your application with the Runtime Agent enabled."}
    </p>
  </div>
);
