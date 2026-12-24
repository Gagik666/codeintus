import JsonView, { type ShouldExpandNodeInitially } from "@uiw/react-json-view";
import { darkTheme } from "@uiw/react-json-view/dark";
import React, { useMemo, useRef, useCallback } from "react";
import { tryParseJson, isHttpUrl } from "../../utils/parsers";
import { encodeJsonPath } from "../../hooks/useTimelineExpansionState";
import { UrlActions } from "../UrlActions/UrlActions";
import styles from "./JsonOrText.module.css";

const EMPTY_PATH_SET: ReadonlySet<string> = new Set();
const ROOT_PATH_KEY = Symbol("root");

export interface JsonOrTextProps {
  collapsed?: boolean | number;
  value: unknown;
  eventId?: string;
  section?: string;
  expandedPaths?: readonly string[];
  onJsonPathToggle?: (id: string, section: string, path: string, expanded: boolean) => void;
}

export const JsonOrText: React.FC<JsonOrTextProps> = React.memo(
  ({ value, eventId, section, expandedPaths, onJsonPathToggle, collapsed = true }) => {
    const parsed = useMemo(() => tryParseJson(value), [value]);
    const persistEnabled = Boolean(eventId && section && onJsonPathToggle);

    const valuePathMapRef = useRef<WeakMap<object, Map<PropertyKey, string>>>(new WeakMap());

    const expandedSet = useMemo(
      () => (expandedPaths && expandedPaths.length > 0 ? new Set(expandedPaths) : EMPTY_PATH_SET),
      [expandedPaths]
    );

    const handleShouldExpand = useCallback<ShouldExpandNodeInitially<object>>(
      (_isExpanded, { keys, value: nodeValue, keyName }) => {
        const path = encodeJsonPath(keys);
        if (nodeValue && typeof nodeValue === "object") {
          let byKey = valuePathMapRef.current.get(nodeValue);
          if (!byKey) {
            byKey = new Map<PropertyKey, string>();
            valuePathMapRef.current.set(nodeValue, byKey);
          }
          byKey.set(keyName !== undefined ? keyName : ROOT_PATH_KEY, path);
        }
        return expandedSet.has(path);
      },
      [expandedSet]
    );

    const handleJsonExpand = useCallback(
      (props: { expand: boolean; value?: object; keyid: string; keyName?: string | number }) => {
        if (!eventId || !section || !onJsonPathToggle || !props.value || typeof props.value !== "object") {
          return;
        }
        const byKey = valuePathMapRef.current.get(props.value);
        const keyLookup: PropertyKey = props.keyName !== undefined ? props.keyName : ROOT_PATH_KEY;
        const path = byKey?.get(keyLookup) ?? byKey?.values().next().value;
        if (!path) return;
        // In @uiw/react-json-view@2.0.0-alpha.41, `expand === false` indicates the node was opened.
        onJsonPathToggle(eventId, section, path, !props.expand);
      },
      [eventId, section, onJsonPathToggle]
    );

    if (parsed) {
      return (
        <JsonView
          value={parsed}
          style={
            {
              ...darkTheme,
              background: "transparent",
              fontSize: "var(--body)",
              fontFamily: "var(--mono)",
              lineHeight: 1.55,
              "--w-rjv-font-family": "var(--mono)",
              "--w-rjv-line-color": "var(--border)",
              "--w-rjv-info-color": "var(--muted)",
              "--w-rjv-type-bigint-color": "var(--warning)",
              "--w-rjv-type-url-color": "var(--info)",
              "--w-rjv-type-undefined-color": "var(--muted)",
              "--w-rjv-type-date-color": "var(--purple)",
              "--w-rjv-type-nan-color": "var(--error)",
              "--w-rjv-color": "var(--secondary)",
              "--w-rjv-key-string": "var(--accent)",
              "--w-rjv-type-string-color": "var(--success)",
              "--w-rjv-type-int-color": "var(--warning)",
              "--w-rjv-type-float-color": "var(--warning)",
              "--w-rjv-type-boolean-color": "var(--warning)",
              "--w-rjv-type-null-color": "var(--error)",
              "--w-rjv-curlybraces-color": "var(--muted)",
              "--w-rjv-brackets-color": "var(--muted)",
              "--w-rjv-colon-color": "var(--muted)",
              "--w-rjv-copied-color": "var(--success)",
              "--w-rjv-copied-success-color": "var(--success)",
              "--w-rjv-background-color": "transparent",
            } as React.CSSProperties
          }
          collapsed={persistEnabled ? false : collapsed}
          shouldExpandNodeInitially={persistEnabled ? handleShouldExpand : undefined}
          onExpand={persistEnabled ? handleJsonExpand : undefined}
          displayDataTypes={false}
          displayObjectSize
          enableClipboard
          indentWidth={20}
        >
          <JsonView.String
            render={(props, { type, value }) => {
              if (type === "value" && isHttpUrl(value)) {
                const { children, ...rest } = props;
                return (
                  <span
                    {...rest}
                    style={{
                      ...rest.style,
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      flexWrap: "wrap",
                    }}
                  >
                    {children}
                    <UrlActions url={value} />
                  </span>
                );
              }
            }}
          />
        </JsonView>
      );
    }
    return <pre className={styles.pre}>{String(value ?? "—")}</pre>;
  }
);

JsonOrText.displayName = "JsonOrText";
