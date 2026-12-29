export const DEFAULT_PAGE_SIZE = 100;
export const PAGE_SIZE_OPTIONS = [25, 50, 100, 200, 500] as const;

export function normalizePageSize(value: unknown): number {
  return PAGE_SIZE_OPTIONS.some(size => size === value) ? value as number : DEFAULT_PAGE_SIZE;
}

export function clampPageOffset(offset: number, total: number, pageSize: number): number {
  const last = Math.max(0, Math.floor((total - 1) / pageSize) * pageSize);
  return Math.min(Math.max(0, Math.floor(offset / pageSize) * pageSize), last);
}
