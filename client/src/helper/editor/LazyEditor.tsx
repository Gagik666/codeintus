import { readPalette } from "../../constants/colors/palette";
import { lazy, Suspense } from "react";
import type { EditorProps } from "@monaco-editor/react";

// Monaco lazy-loaded — keeps it out of the main bundle
const MonacoEditor = lazy(() => import("@monaco-editor/react"));

interface LazyEditorProps extends EditorProps {
  fallbackHeight?: string | number;
}

export const LazyEditor = ({ fallbackHeight = "100%", ...props }: LazyEditorProps) => (
  <Suspense
    fallback={
      <div
        style={{
          height: fallbackHeight,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "var(--muted)",
          fontSize: 12,
          fontFamily: "var(--mono)",
        }}
      >
        Loading editor…
      </div>
    }
  >
    <MonacoEditor
      theme="codeintus"
      {...props}
      beforeMount={monaco => {
        const colors = readPalette();
        monaco.editor.defineTheme("codeintus", {
          base: "vs-dark",
          inherit: true,
          rules: [],
          colors: {
            "editor.background": colors.canvas,
            "editor.foreground": colors.text,
            "editor.lineHighlightBackground": colors.panel,
            "editor.selectionBackground": colors.selected,
            "editorLineNumber.foreground": colors.muted,
            "editorLineNumber.activeForeground": colors.accent,
            "editorCursor.foreground": colors.accent,
            "editorWidget.background": colors.panel,
            "editorWidget.border": colors.border,
            "focusBorder": colors.accent,
          },
        });
        props.beforeMount?.(monaco);
      }}
    />
  </Suspense>
);
