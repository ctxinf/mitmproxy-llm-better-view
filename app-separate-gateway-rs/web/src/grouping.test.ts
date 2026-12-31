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

test("inferred session label explains the source and warns it is not a conversation ID", () => {
  const base = row("a", 100, "0123456789abcdef");
  for (const source of ["x-session-affinity", "prompt_cache_key"]) {
    const [group] = groupFlows([{ ...base, session_source: `affinity:${source}` }], false, true, 30)[0].sessions;
    assert.equal(group.label, "Session (inferred) · 01234567");
    assert.match(group.tooltip ?? "", new RegExp(source));
    assert.match(group.tooltip ?? "", /different conversations/);
  }
});
test("a chained response inherits an inferred group label when an affinity member is visible", () => {
  const a = { ...row("a", 100, "same"), session_source: "previous_response_id" };
  const b = { ...row("b", 90, "same"), session_source: "affinity:prompt_cache_key" };
  const [group] = groupFlows([a, b], false, true, 30)[0].sessions;
  assert.equal(group.label, "Session (inferred) · same");
  assert.match(group.tooltip ?? "", /previous_response_id, prompt_cache_key/);
  assert.deepEqual(group.items, [a, b]);
});
test("explicit session and response labels stay distinct, with source tooltip", () => {
  const rows = [
    row("a", 100, "explicit1"),
    { ...row("b", 90, "response1"), session_source: "response_id" },
    row("c", 80),
  ];
  const groups = groupFlows(rows, false, true, 30)[0].sessions;
  assert.deepEqual(groups.map(group => group.label), [
    "Conversation · explicit", "Responses session · response", "",
  ]);
  assert.equal(groups[0].tooltip, "Grouping source: x-session-id");
  assert.equal(groups[1].tooltip, "Grouping source: response_id");
  assert.equal(groups[2].tooltip, undefined);
});
