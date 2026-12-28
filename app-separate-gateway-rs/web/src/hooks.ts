import { useCallback, useEffect, useState } from "react";

// Persist general UI state (display toggles, section collapse) in localStorage.
export function useLocalStorageState<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });

  const update = useCallback(
    (next: T | ((prev: T) => T)) => {
      setValue((prev) => {
        const resolved = typeof next === "function" ? (next as (p: T) => T)(prev) : next;
        try {
          localStorage.setItem(key, JSON.stringify(resolved));
        } catch {
          // Ignore quota/security errors.
        }
        return resolved;
      });
    },
    [key],
  );

  return [value, update] as const;
}

// Persist detail-level item collapse state in sessionStorage.
export function useSessionStorageState<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = sessionStorage.getItem(key);
      return raw === null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(key);
      setValue(raw === null ? initial : (JSON.parse(raw) as T));
    } catch {
      setValue(initial);
    }
  }, [key, initial]);

  const update = useCallback(
    (next: T | ((prev: T) => T)) => {
      setValue((prev) => {
        const resolved = typeof next === "function" ? (next as (p: T) => T)(prev) : next;
        try {
          sessionStorage.setItem(key, JSON.stringify(resolved));
        } catch {
          // Ignore quota/security errors.
        }
        return resolved;
      });
    },
    [key],
  );

  return [value, update] as const;
}

// Lightweight global toast event bus for copy/save feedback.
export interface ToastMessage {
  id: number;
  text: string;
  tone: "default" | "error";
}

type ToastListener = (msg: ToastMessage) => void;
const listeners = new Set<ToastListener>();
let nextToastId = 1;

export function notify(text: string, tone: "default" | "error" = "default") {
  const msg: ToastMessage = { id: nextToastId++, text, tone };
  listeners.forEach((fn) => fn(msg));
}

export function copyText(text: string, label = "Copied to clipboard") {
  if (!navigator.clipboard) {
    notify("Clipboard unavailable", "error");
    return;
  }
  navigator.clipboard
    .writeText(text)
    .then(() => notify(label))
    .catch(() => notify("Copy failed", "error"));
}

export function useToasts() {
  const [items, setItems] = useState<ToastMessage[]>([]);

  useEffect(() => {
    const onToast: ToastListener = (msg) => {
      setItems((prev) => [...prev.slice(-2), msg]);
      window.setTimeout(() => {
        setItems((prev) => prev.filter((item) => item.id !== msg.id));
      }, 2400);
    };
    listeners.add(onToast);
    return () => {
      listeners.delete(onToast);
    };
  }, []);

  return items;
}
