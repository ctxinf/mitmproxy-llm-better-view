export interface MultiSelectClickInput {
  selected: ReadonlySet<string>;
  orderedIds: readonly string[];
  anchorId: string | null;
  targetId: string;
  shiftKey: boolean;
}

export interface MultiSelectClickResult {
  selected: Set<string>;
  anchorId: string;
}

export function applyMultiSelectClick({
  selected,
  orderedIds,
  anchorId,
  targetId,
  shiftKey,
}: MultiSelectClickInput): MultiSelectClickResult {
  const next = new Set(selected);

  if (shiftKey && anchorId) {
    const start = orderedIds.indexOf(anchorId);
    const end = orderedIds.indexOf(targetId);
    if (start !== -1 && end !== -1) {
      const lo = Math.min(start, end);
      const hi = Math.max(start, end);
      for (let i = lo; i <= hi; i += 1) {
        next.add(orderedIds[i]);
      }
      return { selected: next, anchorId };
    }
  }

  if (next.has(targetId)) {
    next.delete(targetId);
  } else {
    next.add(targetId);
  }
  return { selected: next, anchorId: targetId };
}

export function pruneSelection(
  selected: ReadonlySet<string>,
  visibleIds: readonly string[],
): Set<string> {
  if (selected.size === 0) return selected as Set<string>;
  const visibleSet = new Set(visibleIds);
  let changed = false;
  for (const id of selected) {
    if (!visibleSet.has(id)) {
      changed = true;
      break;
    }
  }
  if (!changed) return selected as Set<string>;
  const next = new Set<string>();
  for (const id of selected) {
    if (visibleSet.has(id)) next.add(id);
  }
  return next;
}
