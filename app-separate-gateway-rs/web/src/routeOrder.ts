export function moveItemById<T extends { id: string }>(
  items: readonly T[],
  draggedId: string,
  beforeId: string | null,
): T[] {
  const fromIdx = items.findIndex((item) => item.id === draggedId);
  if (fromIdx === -1) return [...items];
  if (beforeId === draggedId) return [...items];

  const next = items.filter((item) => item.id !== draggedId);
  const moved = items[fromIdx];

  if (beforeId !== null) {
    const targetIdx = next.findIndex((item) => item.id === beforeId);
    if (targetIdx !== -1) {
      next.splice(targetIdx, 0, moved);
      return next;
    }
  }

  next.push(moved);
  return next;
}
