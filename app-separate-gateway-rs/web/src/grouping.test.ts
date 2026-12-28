import { test } from "node:test";
import assert from "node:assert/strict";
import { groupFlows } from "./grouping";
import type { Flow } from "./types";
const row = (id: string, started: number, session = "") =>
  ({ id, started, session, session_source: "x-session-id" }) as Flow;
test("adjacent short gaps remain one time group", () => {
  const rows = [
    row("a", 10000000),
    row("b", 9999000),
    row("c", 2000),
    row("d", 1000),
  ];
  assert.deepEqual(
    groupFlows(rows, true, false, 5).map((g) => g.items.map((r) => r.id)),
    [
      ["a", "b"],
      ["c", "d"],
    ],
  );
  assert.equal(groupFlows(rows, false, false, 5).length, 1);
});
test("session grouping never coalesces unknown rows", () => {
  const rows = [
    row("a", 100, "same"),
    row("b", 90),
    row("c", 80, "same"),
    row("d", 70),
  ];
  const groups = groupFlows(rows, false, true, 30)[0].sessions;
  assert.deepEqual(
    groups.map((g) => g.items.map((r) => r.id)),
    [["a", "c"], ["b"], ["d"]],
  );
});
