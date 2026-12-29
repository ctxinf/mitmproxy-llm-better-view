import assert from "node:assert/strict";
import test from "node:test";
import { parseCleanupRange, presetToInputRange } from "./cleanupRange";

test("presetToInputRange generates expected bounds for older-than, recent, and all presets", () => {
  const now = new Date(2026, 5, 15, 12, 30, 0, 0).getTime();

  const older7d = presetToInputRange("older_7d", now);
  assert.equal(older7d.from, "");
  assert.equal(older7d.to, "2026-06-08T12:30");

  const last1h = presetToInputRange("last_1h", now);
  assert.equal(last1h.from, "2026-06-15T11:30");
  assert.equal(last1h.to, "");

  const all = presetToInputRange("all", now);
  assert.deepEqual(all, { from: "", to: "" });
});

test("parseCleanupRange validates ordering and empty bounds", () => {
  assert.deepEqual(parseCleanupRange("", ""), {
    fromMs: null,
    toMs: null,
    error: null,
  });

  const valid = parseCleanupRange("2026-06-01T00:00", "2026-06-02T00:00");
  assert.equal(valid.error, null);
  assert.ok(valid.fromMs !== null && valid.toMs !== null && valid.fromMs < valid.toMs);

  const reversed = parseCleanupRange("2026-06-05T10:00", "2026-06-04T10:00");
  assert.equal(reversed.error, "Start time must be before end time.");
});
