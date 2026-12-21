import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, InputHTMLAttributes } from "react";

export interface DebouncedTextInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> {
  value: string;
  onValueChange: (value: string) => void;
  onImmediateValueChange?: (value: string) => void;
  delayMs?: number;
}

/**
 * Local-first text input: keystrokes update only this leaf input, while the
 * parent (and its large transceiver subtree) is notified after a short pause or
 * on blur/Enter. Prevents every typed character from re-rendering the entire
 * MediaDeck on WebKitGTK.
 */
export function DebouncedTextInput({
  value,
  onValueChange,
  onImmediateValueChange,
  delayMs = 140,
  onBlur,
  onKeyDown,
  ...inputProps
}: DebouncedTextInputProps) {
  const [draft, setDraft] = useState(value);
  const timerRef = useRef<number | null>(null);
  const emittedRef = useRef(value);
  const draftRef = useRef(value);
  draftRef.current = draft;

  useEffect(() => {
    if (value !== emittedRef.current) {
      emittedRef.current = value;
      draftRef.current = value;
      setDraft(value);
    }
  }, [value]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const flush = (nextValue: string) => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (nextValue !== emittedRef.current) {
      emittedRef.current = nextValue;
      onValueChange(nextValue);
    }
  };

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const next = event.target.value;
    draftRef.current = next;
    setDraft(next);
    onImmediateValueChange?.(next);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      flush(next);
    }, delayMs);
  };

  return (
    <input
      {...inputProps}
      value={draft}
      onChange={handleChange}
      onBlur={(event) => {
        flush(draftRef.current);
        onBlur?.(event);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === "Tab") {
          flush(draftRef.current);
        }
        onKeyDown?.(event);
      }}
    />
  );
}
