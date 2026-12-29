import test from "node:test";
import assert from "node:assert/strict";
import { formatBuildTime } from "./components/VersionBadge";

test("build timestamp is formatted in the viewer's local timezone", () => {
  const previous = process.env.TZ;
  const timestamp = Date.UTC(2026, 11, 29, 4, 15, 0);
  try {
    process.env.TZ = "Asia/Tokyo";
    assert.equal(formatBuildTime(timestamp), "2026-12-29 13:15");
    process.env.TZ = "America/Los_Angeles";
    assert.equal(formatBuildTime(timestamp), "2026-12-28 20:15");
    assert.equal(formatBuildTime(undefined), "");
    assert.equal(formatBuildTime(NaN), "");
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});
