import { useMemo } from "react";
import { SmartViewer } from "./SmartViewer";

function isInlineScalar(val: unknown): boolean {
  return (
    val === null ||
    typeof val === "number" ||
    typeof val === "boolean" ||
    (typeof val === "string" && !val.includes("\n") && val.length <= 160)
  );
}

// Replicates original ToolArgs.vue: clean horizontal key-value rows without noisy format bars.
export function ToolArgs({
  args,
}: {
  args: string | Record<string, unknown> | unknown;
}) {
  const parsed = useMemo(() => {
    if (args === null || args === undefined || args === "") {
      return { kind: "empty" as const };
    }
    if (typeof args === "string") {
      try {
        const value = JSON.parse(args);
        if (value && typeof value === "object" && !Array.isArray(value)) {
          return {
            kind: "object" as const,
            entries: Object.entries(value as Record<string, unknown>),
          };
        }
        return { kind: "text" as const, text: JSON.stringify(value, null, 2) };
      } catch {
        return { kind: "text" as const, text: args };
      }
    }
    if (typeof args === "object" && !Array.isArray(args)) {
      return {
        kind: "object" as const,
        entries: Object.entries(args as Record<string, unknown>),
      };
    }
    return { kind: "text" as const, text: JSON.stringify(args, null, 2) };
  }, [args]);

  if (parsed.kind === "empty") {
    return <p className="cf-muted llm-param-empty">No arguments</p>;
  }

  if (parsed.kind === "text") {
    return <SmartViewer text={parsed.text} hideFormatBar />;
  }

  if (parsed.entries.length === 0) {
    return <p className="cf-muted llm-param-empty">{"{}"}</p>;
  }

  return (
    <div className="llm-tool-args">
      {parsed.entries.map(([key, val]) => {
        if (isInlineScalar(val)) {
          return (
            <div key={key} className="llm-tool-arg">
              <div className="llm-tool-arg__key">{key}</div>
              <div className="llm-tool-arg__val llm-tool-arg__scalar cf-mono">
                {val === null ? "null" : String(val)}
              </div>
            </div>
          );
        }
        const text =
          typeof val === "string" ? val : JSON.stringify(val, null, 2) ?? String(val);
        return (
          <div key={key} className="llm-tool-arg">
            <div className="llm-tool-arg__key">{key}</div>
            <div className="llm-tool-arg__val">
              <SmartViewer text={text} hideFormatBar />
            </div>
          </div>
        );
      })}
    </div>
  );
}
