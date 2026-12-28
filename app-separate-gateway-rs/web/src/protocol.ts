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
const services = {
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
  if (sse && kind === "response" && standard !== "other") {
    const result = services[standard].transfer(text);
    if (result.success) return { data: result.data };
    return { data: text, error: result.error ?? "Stream not recognized" };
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
