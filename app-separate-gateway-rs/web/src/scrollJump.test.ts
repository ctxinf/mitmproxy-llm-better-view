import assert from "node:assert/strict";
import test from "node:test";
import { computeScrollJumpState } from "./scrollJump";

test("scroll jump buttons stay hidden when content does not overflow", () => {
  assert.deepEqual(computeScrollJumpState(0, 500, 500), {
    hasScroll: false,
    atTop: true,
    atBottom: true,
    showButtons: false,
  });
  assert.equal(computeScrollJumpState(0, 520, 500).showButtons, false);
});

test("scroll jump buttons show only in the middle of a scrollable container", () => {
  assert.equal(computeScrollJumpState(0, 1500, 500).showButtons, false);
  assert.equal(computeScrollJumpState(20, 1500, 500).showButtons, false);
  assert.equal(computeScrollJumpState(200, 1500, 500).showButtons, true);
  assert.equal(computeScrollJumpState(975, 1500, 500).showButtons, true);
  assert.equal(computeScrollJumpState(980, 1500, 500).showButtons, false);
  assert.equal(computeScrollJumpState(1000, 1500, 500).showButtons, false);
});
