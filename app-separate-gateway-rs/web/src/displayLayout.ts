import { DEFAULT_DISPLAY_LAYOUT, type DisplayFieldId, type DisplayLayout } from "./types";

const fields = [...DEFAULT_DISPLAY_LAYOUT.line1, ...DEFAULT_DISPLAY_LAYOUT.line2];

// Old v7 layouts had one combined Method & path field (id "path"). Keep both
// adjacent on its original line and inherit its checkbox state, but after
// migration preserve each separately. Repair invalid/missing saved fields
// without discarding the layout of the known fields.
export function migrateDisplayLayout(value: unknown): DisplayLayout {
  if (typeof value !== "object" || value === null) return DEFAULT_DISPLAY_LAYOUT;
  const saved = value as { line1?: unknown; line2?: unknown; enabled?: unknown };
  if (!Array.isArray(saved.line1) || !Array.isArray(saved.line2)) return DEFAULT_DISPLAY_LAYOUT;
  const flags = typeof saved.enabled === "object" && saved.enabled !== null
    ? saved.enabled as Partial<Record<DisplayFieldId, unknown>> : {};
  const legacy = !saved.line1.includes("method") && !saved.line2.includes("method") &&
    typeof flags.method !== "boolean";
  const seen = new Set<DisplayFieldId>();
  function append(target: DisplayFieldId[], field: unknown) {
    if (typeof field !== "string" || !fields.includes(field as DisplayFieldId)) return;
    const id = field as DisplayFieldId;
    if (seen.has(id)) return;
    seen.add(id);
    target.push(id);
  }
  function readLine(arr: unknown[]): DisplayFieldId[] {
    const result: DisplayFieldId[] = [];
    for (const field of arr) {
      if (legacy && field === "path") append(result, "method");
      append(result, field);
    }
    return result;
  }
  const line1 = readLine(saved.line1);
  const line2 = readLine(saved.line2);
  for (const id of DEFAULT_DISPLAY_LAYOUT.line1) {
    if (id === "finish_reason" && !seen.has("finish_reason")) {
      const idx1 = line1.indexOf("message_count");
      if (idx1 !== -1) {
        seen.add("finish_reason");
        line1.splice(idx1 + 1, 0, "finish_reason");
        continue;
      }
      const idx2 = line2.indexOf("message_count");
      if (idx2 !== -1) {
        seen.add("finish_reason");
        line2.splice(idx2 + 1, 0, "finish_reason");
        continue;
      }
    }
    append(line1, id);
  }
  for (const id of DEFAULT_DISPLAY_LAYOUT.line2) append(line2, id);
  const enabled = { ...DEFAULT_DISPLAY_LAYOUT.enabled };
  for (const id of fields) {
    const flag = flags[id];
    if (typeof flag === "boolean") enabled[id] = flag;
  }
  if (legacy && typeof flags.path === "boolean") enabled.method = flags.path;
  return { line1, line2, enabled };
}
