import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseContent } from "../web/src/protocol";
import type { Standard } from "../web/src/types";

type Capture = { standard: Standard; model: string; stream: boolean; raw: string };
const captures: Capture[] = JSON.parse(readFileSync(0, "utf8"));
assert.equal(captures.length, 14);
for (const { standard, model, stream, raw } of captures) {
  const parsed = parseContent(standard, raw, "response", stream);
  assert.equal(parsed.error, undefined);
  const d = parsed.data as Record<string, any>;
  switch (standard) {
    case "openai":
      assert.equal(d.model, model);
      assert.equal(d.choices[0].message.content, "Example answer.");
      assert.equal(d.usage.total_tokens, 9);
      break;
    case "claude":
      assert.equal(d.model, model);
      assert.deepEqual(d.content, [{ type: "text", text: "Example answer." }]);
      assert.equal(d.stop_reason, "end_turn");
      assert.equal(d.usage.output_tokens, 2);
      break;
    case "gemini":
      assert.equal(d.modelVersion, model);
      assert.deepEqual(d.candidates[0].content.parts, [
        { thought: true, text: "Fixture thought." }, { text: "Example answer." },
      ]);
      assert.equal(d.usageMetadata.totalTokenCount, 9);
      break;
    default:
      assert.fail("Unexpected wire format " + standard);
  }
}
