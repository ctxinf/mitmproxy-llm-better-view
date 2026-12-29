import assert from "node:assert/strict";
import test from "node:test";
import { PAGE_SIZE_OPTIONS, DEFAULT_PAGE_SIZE, normalizePageSize, clampPageOffset } from "./pageSize";

test("stored page size is restricted to supported server limits", () => {
  for (const value of PAGE_SIZE_OPTIONS) assert.equal(normalizePageSize(value), value);
  for (const value of [null, undefined, "25", 0, -100, 501, 1.5, {}, NaN]) {
    assert.equal(normalizePageSize(value), DEFAULT_PAGE_SIZE);
  }
});

test("after delete or filtering an obsolete page clamps to last valid offset", () => {
  assert.equal(clampPageOffset(200, 199, 100), 100);
  assert.equal(clampPageOffset(100, 101, 100), 100);
  assert.equal(clampPageOffset(100, 100, 100), 0);
  assert.equal(clampPageOffset(100, 0, 100), 0);
  assert.equal(clampPageOffset(105, 500, 100), 100);
});
