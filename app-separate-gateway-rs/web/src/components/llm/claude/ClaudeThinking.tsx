import { BetterDetails } from "../shared/BetterDetails";
import { SmartViewer } from "../shared/SmartViewer";

// Anthropic can replace thinking text with an opaque redacted_thinking block.
// Keep it distinct from visible thinking and leave its raw data to the raw payload view.
export interface RedactedThinkingBlock {
  type: "redacted_thinking";
  data?: unknown;
}

export function ClaudeThinking({
  text,
  redacted = false,
  defaultOpen = false,
}: {
  text?: string;
  redacted?: boolean;
  defaultOpen?: boolean;
}) {
  return (
    <BetterDetails title={redacted ? "redacted thinking" : "thinking"} defaultOpen={defaultOpen} minimal>
      {redacted ? (
        <span>Thinking content is redacted by the provider.</span>
      ) : text ? (
        <SmartViewer text={text} hideFormatBar />
      ) : (
        <span>No visible thinking text.</span>
      )}
    </BetterDetails>
  );
}
