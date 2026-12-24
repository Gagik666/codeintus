import { useLayoutEffect, useRef, type ReactNode } from "react";
import styles from "./IntegrationDialog.module.css";

interface Props {
  children: ReactNode;
  onClose: () => void;
  testId: string;
}

export function IntegrationDialog({ children, onClose, testId }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={ref}
      className={styles.dialog}
      data-testid={testId}
      aria-labelledby="integration-title"
      onCancel={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={styles.content}>{children}</div>
    </dialog>
  );
}
