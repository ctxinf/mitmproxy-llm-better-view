import assert from "node:assert/strict";
import test from "node:test";
import { moveItemById } from "./routeOrder";

test("moveItemById reorders before target or to end cleanly", () => {
  const rows = [{ id: "r1" }, { id: "r2" }, { id: "r3" }, { id: "r4" }];

  assert.deepEqual(
    moveItemById(rows, "r3", "r1").map((r) => r.id),
    ["r3", "r1", "r2", "r4"],
  );

  assert.deepEqual(
    moveItemById(rows, "r1", null).map((r) => r.id),
    ["r2", "r3", "r4", "r1"],
  );

  assert.deepEqual(
    moveItemById(rows, "r2", "r2").map((r) => r.id),
    ["r1", "r2", "r3", "r4"],
  );
});
