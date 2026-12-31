import type { ReactNode } from "react";
import type { ClaudeRequest } from "@/types/claude/claude-request";
import type { ClaudeResponse } from "@/types/claude/claude-response";
import type { GeminiRequest } from "@/types/gemini/request";
import type { GeminiResponse } from "@/types/gemini/response";
import type { OpenaiChatRequest } from "@/types/openai/chat-request";
import type { OpenaiChatResponse } from "@/types/openai/chat-response";
import type { OpenaiResponseRequest } from "@/types/openai-response/response-request";
import { summaryPart, type SummaryPart } from "../../summarySettings";
import type { Standard } from "../../types";
import { ClaudeRequestView } from "./claude/ClaudeRequestView";
import { ClaudeResponseView } from "./claude/ClaudeResponseView";
import { EmbeddingRequestView } from "./embedding/EmbeddingRequestView";
import { EmbeddingResponseView } from "./embedding/EmbeddingResponseView";
import { GeminiRequestView } from "./gemini/GeminiRequestView";
import { GeminiResponseView } from "./gemini/GeminiResponseView";
import { OpenaiChatRequestView } from "./openai/OpenaiChatRequestView";
import { OpenaiChatResponseView } from "./openai/OpenaiChatResponseView";
import { OpenaiResponsesRequestView } from "./openai-response/OpenaiResponsesRequestView";
import { OpenaiResponsesResponseView } from "./openai-response/OpenaiResponsesResponseView";
import { RerankRequestView } from "./rerank/RerankRequestView";
import { RerankResponseView } from "./rerank/RerankResponseView";
import { SystemOneRequestView } from "./systemone/SystemOneRequestView";
import { SystemOneResponseView } from "./systemone/SystemOneResponseView";

export type RegisteredStandard = Exclude<Standard, "other">;

export interface ProtocolRenderContext {
  path: string;
  sseEvents: number;
  requestData?: unknown;
}

export interface ProtocolSummaryContext {
  sseEvents: number;
}

export type ProtocolGroup = "llm" | "specialized";

export interface ProtocolPlugin {
  id: RegisteredStandard;
  group: ProtocolGroup;
  description: string;
  /** Request field name used for FlowListPane item count tooltip */
  itemCountField: string;
  extractSummary: (
    req: Record<string, unknown> | null,
    res: Record<string, unknown> | null,
    ctx: ProtocolSummaryContext,
  ) => { reqParts: SummaryPart[]; resParts: SummaryPart[] };
  renderRequest: (data: unknown, ctx: ProtocolRenderContext) => ReactNode;
  renderResponse: (data: unknown, ctx: ProtocolRenderContext) => ReactNode;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function asNum(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function tokenSummaryPart(total: number, cached: number, inputTotal: number): SummaryPart {
  if (cached > 0 && inputTotal > 0) {
    const pct = Math.min(100, Math.round((cached / inputTotal) * 100));
    return summaryPart("tokens", total.toLocaleString(), {
      text: `(${pct}%)`,
      title: `Cache hit rate: ${pct}%`,
      tone: "good",
    });
  }
  return summaryPart("tokens", total.toLocaleString());
}

const openaiChatPlugin: ProtocolPlugin = {
  id: "openai",
  group: "llm",
  description: "OpenAI / compatible Chat Completions (/chat/completions)",
  itemCountField: "messages",
  extractSummary(req, res, { sseEvents }) {
    const reqParts: SummaryPart[] = [];
    const resParts: SummaryPart[] = [];
    if (req) {
      const msgs = Array.isArray(req.messages) ? req.messages.length : 0;
      const tools = Array.isArray(req.tools) ? req.tools.length : 0;
      reqParts.push(summaryPart("messages", msgs));
      if (tools > 0) reqParts.push(summaryPart("tools", tools));
      reqParts.push(summaryPart("stream", req.stream ? "true" : "false"));
    }
    if (res) {
      const choices = Array.isArray(res.choices) ? res.choices : [];
      const usage = asRecord(res.usage);
      const tokens = asNum(usage?.total_tokens);
      const promptDetails = asRecord(usage?.prompt_tokens_details);
      const cached =
        asNum(promptDetails?.cached_tokens) ||
        asNum(usage?.cached_tokens) ||
        asNum(usage?.prompt_cache_hit_tokens);
      const promptTokens = asNum(usage?.prompt_tokens);
      const finish = [
        ...new Set(
          choices
            .map((c) => asRecord(c)?.finish_reason)
            .filter((x): x is string => typeof x === "string" && x.length > 0),
        ),
      ].join(", ");
      resParts.push(summaryPart("choices", choices.length));
      if (tokens > 0) resParts.push(tokenSummaryPart(tokens, cached, promptTokens));
      if (finish) resParts.push(summaryPart("finish", finish));
      if (sseEvents > 0) resParts.push(summaryPart("sse_events", sseEvents));
    }
    return { reqParts, resParts };
  },
  renderRequest: (data) => <OpenaiChatRequestView data={data as OpenaiChatRequest} />,
  renderResponse: (data, { sseEvents }) => (
    <OpenaiChatResponseView data={data as OpenaiChatResponse} sseEvents={sseEvents} />
  ),
};

const openaiResponsesPlugin: ProtocolPlugin = {
  id: "openai-response",
  group: "llm",
  description: "OpenAI Responses API (/v1/responses)",
  itemCountField: "input",
  extractSummary(req, res, { sseEvents }) {
    const reqParts: SummaryPart[] = [];
    const resParts: SummaryPart[] = [];
    if (req) {
      const input = req.input;
      const count = Array.isArray(input) ? input.length : input ? 1 : 0;
      const tools = Array.isArray(req.tools) ? req.tools.length : 0;
      reqParts.push(summaryPart("inputs", count));
      if (tools > 0) reqParts.push(summaryPart("tools", tools));
      reqParts.push(summaryPart("stream", req.stream ? "true" : "false"));
    }
    if (res) {
      const target = asRecord(res.response) ?? res;
      const output = Array.isArray(target.output) ? target.output.length : 0;
      const usage = asRecord(target.usage);
      const tokens = asNum(usage?.total_tokens);
      const inputDetails =
        asRecord(usage?.input_tokens_details) ?? asRecord(usage?.prompt_tokens_details);
      const cached = asNum(inputDetails?.cached_tokens) || asNum(usage?.cached_tokens);
      const inputTokens = asNum(usage?.input_tokens) || asNum(usage?.prompt_tokens);
      const status = typeof target.status === "string" ? target.status : "";
      if (output > 0) resParts.push(summaryPart("outputs", output));
      if (tokens > 0) resParts.push(tokenSummaryPart(tokens, cached, inputTokens));
      if (status) resParts.push(summaryPart("status", status));
      if (sseEvents > 0) resParts.push(summaryPart("sse_events", sseEvents));
    }
    return { reqParts, resParts };
  },
  renderRequest: (data) => <OpenaiResponsesRequestView data={data as OpenaiResponseRequest} />,
  renderResponse: (data) => <OpenaiResponsesResponseView data={data} />,
};

const openaiEmbeddingPlugin: ProtocolPlugin = {
  id: "openai-embedding",
  group: "specialized",
  description: "OpenAI / vLLM Embeddings API (/v1/embeddings)",
  itemCountField: "input",
  extractSummary(req, res) {
    const reqParts: SummaryPart[] = [];
    const resParts: SummaryPart[] = [];
    if (req) {
      const input = req.input;
      const count = Array.isArray(input) ? input.length : typeof input === "string" ? 1 : 0;
      reqParts.push(summaryPart("inputs", count));
    }
    if (res) {
      const items = Array.isArray(res.data) ? res.data : [];
      const firstEmb = asRecord(items[0])?.embedding;
      const dim = Array.isArray(firstEmb) ? firstEmb.length : 0;
      if (items.length > 0) {
        resParts.push(
          summaryPart("outputs", dim > 0 ? `${items.length} × ${dim}d` : items.length),
        );
      }
      const usage = asRecord(res.usage);
      const tokens = asNum(usage?.total_tokens) || asNum(usage?.prompt_tokens);
      if (tokens > 0) resParts.push(summaryPart("tokens", tokens.toLocaleString()));
    }
    return { reqParts, resParts };
  },
  renderRequest: (data) => <EmbeddingRequestView data={asRecord(data) ?? {}} />,
  renderResponse: (data, { requestData }) => (
    <EmbeddingResponseView
      data={asRecord(data) ?? {}}
      requestData={asRecord(requestData) ?? undefined}
    />
  ),
};

const claudePlugin: ProtocolPlugin = {
  id: "claude",
  group: "llm",
  description: "Anthropic Claude Messages API (/v1/messages)",
  itemCountField: "messages",
  extractSummary(req, res, { sseEvents }) {
    const reqParts: SummaryPart[] = [];
    const resParts: SummaryPart[] = [];
    if (req) {
      const msgs = Array.isArray(req.messages) ? req.messages.length : 0;
      const tools = Array.isArray(req.tools) ? req.tools.length : 0;
      reqParts.push(summaryPart("messages", msgs));
      if (tools > 0) reqParts.push(summaryPart("tools", tools));
      reqParts.push(summaryPart("stream", req.stream ? "true" : "false"));
    }
    if (res) {
      const content = Array.isArray(res.content) ? res.content.length : 0;
      const usage = asRecord(res.usage);
      const inputTokens = asNum(usage?.input_tokens);
      const cacheRead = asNum(usage?.cache_read_input_tokens);
      const cacheCreate = asNum(usage?.cache_creation_input_tokens);
      const outputTokens = asNum(usage?.output_tokens);
      const totalInput = inputTokens + cacheRead + cacheCreate;
      const total = totalInput + outputTokens;
      const stop = typeof res.stop_reason === "string" ? res.stop_reason : "";
      if (content > 0) resParts.push(summaryPart("blocks", content));
      if (total > 0) resParts.push(tokenSummaryPart(total, cacheRead, totalInput));
      if (stop) resParts.push(summaryPart("stop_reason", stop));
      if (sseEvents > 0) resParts.push(summaryPart("sse_events", sseEvents));
    }
    return { reqParts, resParts };
  },
  renderRequest: (data) => <ClaudeRequestView data={data as ClaudeRequest} />,
  renderResponse: (data, { sseEvents }) => (
    <ClaudeResponseView data={data as ClaudeResponse} sseEvents={sseEvents} />
  ),
};

const geminiPlugin: ProtocolPlugin = {
  id: "gemini",
  group: "llm",
  description: "Google Gemini generateContent / streamGenerateContent",
  itemCountField: "contents",
  extractSummary(req, res, { sseEvents }) {
    const reqParts: SummaryPart[] = [];
    const resParts: SummaryPart[] = [];
    if (req) {
      const inner = asRecord(req.request) ?? req;
      const contents = Array.isArray(inner.contents) ? inner.contents.length : 0;
      const tools = Array.isArray(inner.tools) ? inner.tools.length : 0;
      reqParts.push(summaryPart("contents", contents));
      if (tools > 0) reqParts.push(summaryPart("tools", tools));
    }
    if (res) {
      const inner = asRecord(res.response) ?? res;
      const candidates = Array.isArray(inner.candidates) ? inner.candidates : [];
      const usage = asRecord(inner.usageMetadata);
      const total = asNum(usage?.totalTokenCount);
      const cached = asNum(usage?.cachedContentTokenCount);
      const promptTokens = asNum(usage?.promptTokenCount);
      const finish = [
        ...new Set(
          candidates
            .map((c) => asRecord(c)?.finishReason)
            .filter((x): x is string => typeof x === "string" && x.length > 0),
        ),
      ].join(", ");
      resParts.push(summaryPart("candidates", candidates.length));
      if (total > 0) resParts.push(tokenSummaryPart(total, cached, promptTokens));
      if (finish) resParts.push(summaryPart("finish", finish));
      if (sseEvents > 0) resParts.push(summaryPart("sse_events", sseEvents));
    }
    return { reqParts, resParts };
  },
  renderRequest: (data, { path }) => <GeminiRequestView data={data as GeminiRequest} path={path} />,
  renderResponse: (data, { sseEvents }) => (
    <GeminiResponseView data={data as GeminiResponse} sseEvents={sseEvents} />
  ),
};

const rerankPlugin: ProtocolPlugin = {
  id: "rerank",
  group: "specialized",
  description: "Cohere / Jina / vLLM Rerank API (/v1/rerank)",
  itemCountField: "documents",
  extractSummary(req, res) {
    const reqParts: SummaryPart[] = [];
    const resParts: SummaryPart[] = [];
    if (req) {
      const docs = Array.isArray(req.documents) ? req.documents.length : 0;
      reqParts.push(summaryPart("inputs", docs));
    }
    if (res) {
      const results = Array.isArray(res.results) ? res.results : [];
      if (results.length > 0) {
        const topScore = asRecord(results[0])?.relevance_score;
        const label =
          typeof topScore === "number" && Number.isFinite(topScore)
            ? `${results.length} (top ${topScore.toFixed(2)})`
            : results.length;
        resParts.push(summaryPart("outputs", label));
      }
      const usage = asRecord(res.usage);
      const tokens = asNum(usage?.total_tokens) || asNum(usage?.prompt_tokens);
      if (tokens > 0) resParts.push(summaryPart("tokens", tokens.toLocaleString()));
    }
    return { reqParts, resParts };
  },
  renderRequest: (data) => <RerankRequestView data={asRecord(data) ?? {}} />,
  renderResponse: (data) => <RerankResponseView data={asRecord(data) ?? {}} />,
};

const systemOnePlugin: ProtocolPlugin = {
  id: "systemone",
  group: "specialized",
  description: "SystemOne Structured Decision API (/v1/systemone)",
  itemCountField: "questions",
  extractSummary(req, res) {
    const reqParts: SummaryPart[] = [];
    const resParts: SummaryPart[] = [];
    if (req) {
      const qs = asRecord(req.questions);
      const qCount = qs ? Object.keys(qs).length : 0;
      reqParts.push(summaryPart("inputs", qCount));
    }
    if (res) {
      const answers = asRecord(res.answers);
      const aCount = answers ? Object.keys(answers).length : 0;
      if (aCount > 0) resParts.push(summaryPart("outputs", aCount));
      const usage = asRecord(res.usage);
      const total =
        asNum(usage?.total_tokens) ||
        asNum(usage?.input_tokens) + asNum(usage?.output_tokens);
      if (total > 0) resParts.push(summaryPart("tokens", total.toLocaleString()));
    }
    return { reqParts, resParts };
  },
  renderRequest: (data) => <SystemOneRequestView data={asRecord(data) ?? {}} />,
  renderResponse: (data) => <SystemOneResponseView data={asRecord(data) ?? {}} />,
};

export const PROTOCOL_PLUGINS: readonly ProtocolPlugin[] = [
  openaiChatPlugin,
  openaiResponsesPlugin,
  claudePlugin,
  geminiPlugin,
  openaiEmbeddingPlugin,
  rerankPlugin,
  systemOnePlugin,
];

const REGISTRY_MAP = new Map<RegisteredStandard, ProtocolPlugin>(
  PROTOCOL_PLUGINS.map((plugin) => [plugin.id, plugin]),
);

export function getProtocolPlugin(standard: Standard): ProtocolPlugin | undefined {
  if (standard === "other") return undefined;
  return REGISTRY_MAP.get(standard);
}

export interface ProtocolOptionItem {
  value: Standard;
  desc: string;
}

export const PROTOCOL_OPTION_GROUPS: readonly ProtocolOptionItem[][] = [
  PROTOCOL_PLUGINS.filter((p) => p.group === "llm").map((p) => ({
    value: p.id as Standard,
    desc: p.description,
  })),
  PROTOCOL_PLUGINS.filter((p) => p.group === "specialized").map((p) => ({
    value: p.id as Standard,
    desc: p.description,
  })),
  [{ value: "other", desc: "Generic HTTP / JSON / text payload" }],
];

export const PROTOCOL_OPTIONS: ProtocolOptionItem[] = PROTOCOL_OPTION_GROUPS.flat();

export const FORCE_RENDER_STANDARDS: RegisteredStandard[] = PROTOCOL_PLUGINS.map((p) => p.id);

export function getItemCountField(standard: Standard): string {
  return getProtocolPlugin(standard)?.itemCountField ?? "messages";
}

/**
 * Fault-isolated summary extractor: a bug or unexpected payload in one protocol plugin
 * can never crash FlowInspector or affect other protocols.
 */
export function safeExtractProtocolSummary(
  standard: Standard,
  req: Record<string, unknown> | null,
  res: Record<string, unknown> | null,
  ctx: ProtocolSummaryContext,
): { reqParts: SummaryPart[]; resParts: SummaryPart[] } {
  const plugin = getProtocolPlugin(standard);
  if (!plugin) return { reqParts: [], resParts: [] };
  try {
    return plugin.extractSummary(req, res, ctx);
  } catch (err) {
    console.error(`[protocol:${standard}] summary extraction failed:`, err);
    return { reqParts: [], resParts: [] };
  }
}
