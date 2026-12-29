import assert from "node:assert/strict";
import test from "node:test";
import { applyMultiSelectClick, pruneSelection } from "./multiSelect";

test("normal click toggles item and sets anchor", () => {
  const ids = ["a", "b", "c", "d"];
  const r1 = applyMultiSelectClick({
    selected: new Set(),
    orderedIds: ids,
    anchorId: null,
    targetId: "b",
    shiftKey: false,
  });
  assert.deepEqual([...r1.selected], ["b"]);
  assert.equal(r1.anchorId, "b");

  const r2 = applyMultiSelectClick({
    selected: r1.selected,
    orderedIds: ids,
    anchorId: r1.anchorId,
    targetId: "b",
    shiftKey: false,
  });
  assert.deepEqual([...r2.selected], []);
  assert.equal(r2.anchorId, "b");
});

test("shift click selects inclusive range forward and backward", () => {
  const ids = ["a", "b", "c", "d", "e"];
  const r1 = applyMultiSelectClick({
    selected: new Set(),
    orderedIds: ids,
    anchorId: null,
    targetId: "b",
    shiftKey: false,
  });
  const r2 = applyMultiSelectClick({
    selected: r1.selected,
    orderedIds: ids,
    anchorId: r1.anchorId,
    targetId: "d",
    shiftKey: true,
  });
  assert.deepEqual([...r2.selected], ["b", "c", "d"]);
  assert.equal(r2.anchorId, "b");

  const r3 = applyMultiSelectClick({
    selected: r2.selected,
    orderedIds: ids,
    anchorId: r2.anchorId,
    targetId: "a",
    shiftKey: true,
  });
  assert.deepEqual(new Set(r3.selected), new Set(["a", "b", "c", "d"]));
  assert.equal(r3.anchorId, "b");
});

test("shift click without valid anchor falls back to single toggle", () => {
  const ids = ["a", "b", "c"];
  const r = applyMultiSelectClick({
    selected: new Set(),
    orderedIds: ids,
    anchorId: "missing",
    targetId: "c",
    shiftKey: true,
  });
  assert.deepEqual([...r.selected], ["c"]);
  assert.equal(r.anchorId, "c");
});

test("pruneSelection drops ids no longer visible and preserves reference when unchanged", () => {
  const initial = new Set(["a", "b"]);
  assert.equal(pruneSelection(initial, ["a", "b", "c"]), initial);
  assert.deepEqual([...pruneSelection(initial, ["b", "c"])], ["b"]);
});
