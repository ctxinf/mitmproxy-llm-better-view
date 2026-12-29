// Keep the first three pages, current neighbours, and final page visible.
// Ellipses represent omitted ranges, never clickable destinations.
export type PageSlot = number | { gapAfter: number };

export function paginationSlots(totalPages: number, current: number): PageSlot[] {
  if (totalPages <= 1) return [];
  const pages = new Set<number>();
  for (const page of [1, 2, 3, current - 1, current, current + 1, totalPages]) {
    if (page >= 1 && page <= totalPages) pages.add(page);
  }
  const sorted = [...pages].sort((a, b) => a - b);
  const slots: PageSlot[] = [];
  for (const page of sorted) {
    const previous = slots.at(-1);
    if (typeof previous === "number") {
      if (page - previous === 2) slots.push(previous + 1);
      else if (page - previous > 2) slots.push({ gapAfter: previous });
    }
    slots.push(page);
  }
  return slots;
}
