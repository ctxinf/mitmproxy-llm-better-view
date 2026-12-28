// Semantic role badge matching original RoleBadge.vue categories.
export function RoleBadge({ role, label }: { role: string; label?: string }) {
  const normalized = role.toLowerCase();
  const variant =
    normalized === "system" || normalized === "developer"
      ? "system"
      : normalized === "user"
        ? "user"
        : normalized === "assistant" || normalized === "model"
          ? "assistant"
          : normalized === "tool" || normalized === "function"
            ? "tool"
            : normalized === "thinking" || normalized === "reasoning"
              ? "thinking"
              : normalized === "image" || normalized === "media"
                ? "image"
                : "default";

  return (
    <span className={`llm-role-badge llm-role-badge--${variant}`}>
      {(label ?? role).toUpperCase()}
    </span>
  );
}
