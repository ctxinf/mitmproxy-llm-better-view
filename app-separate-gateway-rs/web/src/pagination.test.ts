import assert from "node:assert/strict";
import { test } from "node:test";
import { paginationSlots } from "./pagination";

test("pagination hides one page and renders all small page counts", () => {
  assert.deepEqual(paginationSlots(0, 1), []);
  assert.deepEqual(paginationSlots(1, 1), []);
  assert.deepEqual(paginationSlots(5, 1), [1, 2, 3, 4, 5]);
});
test("pagination includes early pages, current neighbors and final page", () => {
  assert.deepEqual(paginationSlots(50, 12), [1,2,3,{gapAfter:3},11,12,13,{gapAfter:13},50]);
  assert.deepEqual(paginationSlots(50, 1), [1,2,3,{gapAfter:3},50]);
  assert.deepEqual(paginationSlots(50, 50), [1,2,3,{gapAfter:3},49,50]);
  assert.deepEqual(paginationSlots(10, 5), [1,2,3,4,5,6,{gapAfter:6},10]);
});
