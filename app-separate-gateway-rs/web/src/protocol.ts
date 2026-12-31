// Reuse original protocol aggregation rather than maintaining a second SSE parser.
import { openaiTransferService } from "../../../src/lib/transfer/openai-transfer-service";
import { openaiResponsesTransferService } from "../../../src/lib/transfer/openai-responses-transfer-service";
import { claudeTransferService } from "../../../src/lib/transfer/claude-transfer-service";
import { geminiTransferService } from "../../../src/lib/transfer/gemini-transfer-service";
import {
  adaptGeminiRequestBody,
  adaptGeminiResponseBody,
} from "../../../src/lib/transfer/gemini-request-adapter";
import type { Standard } from "./types";
const services: Partial<Record<Standard, { transfer(text: string): { success: boolean; data?: unknown; error?: string } }>> = {
  openai: openaiTransferService,
  "openai-response": openaiResponsesTransferService,
  claude: claudeTransferService,
  gemini: geminiTransferService,
};
export function parseContent(
  standard: Standard,
  text: string,
  kind: "request" | "response",
  sse: boolean,
): { data: unknown; error?: string } {
  const service = services[standard];
  if (sse && kind === "response" && service) {
    try {
      const result = service.transfer(text);
      if (result.success) return { data: result.data };
      return { data: text, error: result.error ?? "Stream not recognized" };
    } catch (err) {
      return {
        data: text,
        error: err instanceof Error ? err.message : "Stream parser failed",
      };
    }
  }
  try {
    let data = JSON.parse(text);
    if (standard === "gemini")
      data = (
        kind === "request"
          ? adaptGeminiRequestBody(data)
          : adaptGeminiResponseBody(data)
      ).adaptedBody;
    return { data };
  } catch {
    return {
      data: text,
      error: text ? "Not a complete JSON payload" : undefined,
    };
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

// Only use an explicit monetary cost from the provider's usage metadata. Token
// counts, model prices, nested upstream-cost breakdowns and user content are
// not substitutes for the actual reported cost.
function priceFromPayload(standard: Standard, payload: unknown): number | undefined {
  const body = record(payload);
  if (!body || standard === "other") return undefined;
  const wrapped = standard === "claude" ? record(body.message) : record(body.response);
  const target = wrapped ?? body;
  const usage = record(target.usage) ?? record(target.usageMetadata);
  const cost = usage?.cost;
  return typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? cost : undefined;
}

/** Prefer the latest explicit usage cost in a stream; it may not survive
 * protocol aggregation (e.g. Claude's cumulative usage or a later Chat chunk).
 * Do not sum per-event costs, which may be cumulative.
 */
export function extractReportedPrice(
  standard: Standard,
  parsedResponse: unknown,
  rawSse?: string,
): number | undefined {
  if (standard === "other") return undefined;
  if (rawSse) {
    const events = rawSse.split(/\r?\n\r?\n/);
    for (let i = events.length - 1; i >= 0; i--) {
      const event = events[i];
      if (!event.includes('"cost"')) continue;
      const data = event.split(/\r?\n/)
        .filter(line => line.startsWith("data:"))
        .map(line => line.slice(5).trimStart())
        .join("\n");
      try {
        const cost = priceFromPayload(standard, JSON.parse(data));
        if (cost !== undefined) return cost;
      } catch {
        // Ignore incomplete or malformed SSE events.
      }
    }
  }
  return priceFromPayload(standard, parsedResponse);
}
