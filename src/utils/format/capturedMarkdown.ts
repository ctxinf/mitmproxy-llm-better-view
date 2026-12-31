import type { Marked } from "marked";
import { escapeHtmlLiteral, unknownTagLiteralExtensions } from "./markdownUnknownTagExtension";

// Captured LLM messages are untrusted data, not web pages. Only Marked's
// formatting elements may become HTML; links and images remain inert text.
export function configureCapturedMarkdown(parser: Marked): Marked {
  return parser.use({
    gfm: true,
    breaks: true,
    async: false,
    extensions: unknownTagLiteralExtensions,
    renderer: {
      html(token) {
        return escapeHtmlLiteral(token.text);
      },
      link(token) {
        const label = this.parser.parseInline(token.tokens);
        const target = referenceText(token.href);
        // Don't repeat the URL of a bare/autolink.
        return `<span class="captured-link-ref">${label}${token.text === token.href ? "" : ` <code>${target}</code>`}</span>`;
      },
      image(token) {
        return `<span class="captured-image-ref">[Image${token.text ? `: ${escapeHtmlLiteral(token.text)}` : ""}] <code>${referenceText(token.href)}</code></span>`;
      },
    },
  });
}

function referenceText(url: string): string {
  // Embedded payloads can be enormous; the full value remains in Raw/JSON.
  return /^data:/i.test(url) ? "[inline data URL]" : escapeHtmlLiteral(url);
}
