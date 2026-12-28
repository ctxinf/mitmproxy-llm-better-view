import { useToasts } from "../hooks";

export function ToastContainer() {
  const toasts = useToasts();
  if (!toasts.length) return null;
  return (
    <div className="cf-toast-stack" role="status" aria-live="polite">
      {toasts.map((item) => (
        <div
          key={item.id}
          className={`cf-toast ${item.tone === "error" ? "is-error" : ""}`}
        >
          {item.text}
        </div>
      ))}
    </div>
  );
}
