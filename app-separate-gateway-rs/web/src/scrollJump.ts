export const SCROLL_JUMP_THRESHOLD_PX = 24;

export interface ScrollJumpState {
  hasScroll: boolean;
  atTop: boolean;
  atBottom: boolean;
  showButtons: boolean;
}

export function computeScrollJumpState(
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
  threshold: number = SCROLL_JUMP_THRESHOLD_PX,
): ScrollJumpState {
  const maxScroll = Math.max(0, scrollHeight - clientHeight);
  const hasScroll = maxScroll > threshold;
  const atTop = scrollTop <= threshold;
  const atBottom = scrollTop >= maxScroll - threshold;
  return {
    hasScroll,
    atTop,
    atBottom,
    showButtons: hasScroll && !atTop && !atBottom,
  };
}
