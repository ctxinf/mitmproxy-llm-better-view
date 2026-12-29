import { servicePath } from "./basePath";

// Canonical IDs are emitted by the backend header classifier. Keep this list
// explicit: arbitrary User-Agent strings must never become image URLs.
export const CLIENT_ICON_CATALOG = new Map<string, string>([
  ["pi", "Pi"],
  ["codex", "Codex"],
  ["claudecode", "Claude Code"],
  ["dsh", "DSH"],
  ["goose", "Goose"],
  ["github-copilot", "GitHub Copilot"],
  ["hermes", "Hermes"],
  ["openclaw", "OpenClaw"],
  ["cline", "Cline"],
  ["aider", "Aider"],
  ["cursor", "Cursor"],
  ["roo-code", "Roo Code"],
  ["gemini-cli", "Gemini CLI"],
  ["opencode", "OpenCode"],
  ["continue", "Continue"],
  ["windsurf", "Windsurf"],
]);

export function clientIcon(client: string): { src: string; label: string } | undefined {
  const label = CLIENT_ICON_CATALOG.get(client);
  return label ? { src: servicePath(`/icons/client-tools/${client}.svg`), label } : undefined;
}
