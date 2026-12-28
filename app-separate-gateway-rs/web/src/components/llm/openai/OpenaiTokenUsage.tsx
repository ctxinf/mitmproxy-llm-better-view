// Replicates original OpenaiTokenUsage.vue: 3-card Input / Output / Total grid
// with cached token percentage, cache write, reasoning, audio/image/video, and cost details.
export function OpenaiTokenUsage({ usage }: { usage: Record<string, unknown> }) {
  const promptTotal = Number(usage.prompt_tokens ?? usage.input_tokens ?? 0);
  const completionTotal = Number(usage.completion_tokens ?? usage.output_tokens ?? 0);
  const total = Number(usage.total_tokens ?? promptTotal + completionTotal);

  const promptDetails = (usage.prompt_tokens_details ??
    usage.input_tokens_details ??
    {}) as Record<string, number | undefined>;
  const completionDetails = (usage.completion_tokens_details ??
    usage.output_tokens_details ??
    {}) as Record<string, number | undefined>;

  const cached = Number(promptDetails.cached_tokens ?? 0);
  const cacheWrite =
    Number(promptDetails.cache_write_tokens ?? 0) +
    Number(usage.claude_cache_creation_5_m_tokens ?? 0) +
    Number(usage.claude_cache_creation_1_h_tokens ?? 0);
  const audioIn = Number(promptDetails.audio_tokens ?? 0);
  const imageIn = Number(promptDetails.image_tokens ?? 0);
  const videoIn = Number(promptDetails.video_tokens ?? 0);

  const reasoning = Number(completionDetails.reasoning_tokens ?? 0);
  const audioOut = Number(completionDetails.audio_tokens ?? 0);

  const cachedPercent = promptTotal > 0 ? Math.round((cached / promptTotal) * 100) : 0;
  const cost = typeof usage.cost === "number" ? usage.cost : null;
  const isByok = usage.is_byok === true;

  const hasInputDetails = cached > 0 || cacheWrite > 0 || audioIn > 0 || imageIn > 0 || videoIn > 0;
  const hasOutputDetails = reasoning > 0 || audioOut > 0;
  const hasTotalDetails = cost !== null || isByok;

  return (
    <div className="llm-usage-cards">
      {/* Input */}
      <div className="llm-usage-card llm-usage-card--input">
        <div className="llm-usage-card__head">
          <span className="llm-usage-card__label">INPUT</span>
          <div className="llm-usage-card__val-row">
            <span className="llm-usage-card__val cf-tabular">{promptTotal.toLocaleString()}</span>
            {cached > 0 && (
              <span
                className="llm-usage-card__cache-pct cf-tabular"
                title={`Cache hit rate: ${cached.toLocaleString()} / ${promptTotal.toLocaleString()} (${cachedPercent}%)`}
              >
                ({cachedPercent}%)
              </span>
            )}
          </div>
        </div>
        {hasInputDetails && (
          <div className="llm-usage-card__details">
            {cached > 0 && (
              <div className="llm-usage-detail is-cache-hit">
                <span className="llm-usage-dot" />
                <span>Cached: {cached.toLocaleString()}</span>
              </div>
            )}
            {cacheWrite > 0 && (
              <div className="llm-usage-detail is-cache-write">
                <span className="llm-usage-dot" />
                <span>Cache Write: {cacheWrite.toLocaleString()}</span>
              </div>
            )}
            {audioIn > 0 && (
              <div className="llm-usage-detail is-audio">
                <span className="llm-usage-dot" />
                <span>Audio: {audioIn.toLocaleString()}</span>
              </div>
            )}
            {imageIn > 0 && (
              <div className="llm-usage-detail is-image">
                <span className="llm-usage-dot" />
                <span>Image: {imageIn.toLocaleString()}</span>
              </div>
            )}
            {videoIn > 0 && (
              <div className="llm-usage-detail is-video">
                <span className="llm-usage-dot" />
                <span>Video: {videoIn.toLocaleString()}</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Output */}
      <div className="llm-usage-card llm-usage-card--output">
        <div className="llm-usage-card__head">
          <span className="llm-usage-card__label">OUTPUT</span>
          <span className="llm-usage-card__val cf-tabular">
            {completionTotal.toLocaleString()}
          </span>
        </div>
        {hasOutputDetails && (
          <div className="llm-usage-card__details">
            {reasoning > 0 && (
              <div className="llm-usage-detail is-reasoning">
                <span className="llm-usage-dot" />
                <span>Reasoning: {reasoning.toLocaleString()}</span>
              </div>
            )}
            {audioOut > 0 && (
              <div className="llm-usage-detail is-audio">
                <span className="llm-usage-dot" />
                <span>Audio: {audioOut.toLocaleString()}</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Total */}
      <div className="llm-usage-card llm-usage-card--total">
        <div className="llm-usage-card__head">
          <span className="llm-usage-card__label">TOTAL</span>
          <span className="llm-usage-card__val cf-tabular">{total.toLocaleString()}</span>
        </div>
        {hasTotalDetails && (
          <div className="llm-usage-card__details">
            {cost !== null && (
              <div className="llm-usage-detail">
                <span className="llm-usage-dot" />
                <span>Cost: ${cost < 0.01 ? cost.toFixed(6) : cost.toFixed(4)}</span>
              </div>
            )}
            {isByok && (
              <div className="llm-usage-detail">
                <span className="llm-usage-dot" />
                <span>BYOK</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
