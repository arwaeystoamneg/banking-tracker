"use client";

import { useState, type InputHTMLAttributes } from "react";
import { d } from "@/lib/decimal";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "defaultValue" | "onChange" | "onBlur"> & {
  value: string;
  onCommit: (text: string) => void;
};

/**
 * A field that saves when you leave it, and only if you typed something different. Until then it shows the live value,
 * so tapping in and out after someone else's edit arrives never writes the old text back.
 */
export function CommitInput({ value, onCommit, ...rest }: Props) {
  const [edit, setEdit] = useState<{ from: string; text: string } | null>(null);
  return (
    <input
      {...rest}
      value={edit?.text ?? value}
      onChange={(event) => {
        const text = event.target.value;
        setEdit((current) => ({ from: current?.from ?? value, text }));
      }}
      onBlur={() => {
        if (edit && edit.text !== edit.from) onCommit(edit.text);
        setEdit(null);
      }}
    />
  );
}

/** Like CommitInput for a number. Blank or unreadable text changes nothing, unless blank has a meaning (`onBlank`). */
export function CommitNumber({
  value,
  onCommit,
  onBlank,
  percent = false,
  ...rest
}: Omit<Props, "value" | "onCommit"> & { value: number | null; onCommit: (n: number) => void; onBlank?: () => void; percent?: boolean }) {
  return (
    <CommitInput
      inputMode="decimal"
      {...rest}
      value={value === null ? "" : percent ? d(value).times(100).toString() : String(value)}
      onCommit={(text) => {
        const cleaned = text.replace(/[$,%\s]/g, "");
        if (!cleaned) return onBlank?.();
        const typed = Number(cleaned);
        if (!Number.isFinite(typed)) return;
        // Decimal math: 4.6 / 100 in floats would save 0.045999999999999996.
        const next = percent ? d(cleaned).dividedBy(100).toNumber() : typed;
        if (next !== value) onCommit(next);
      }}
    />
  );
}
