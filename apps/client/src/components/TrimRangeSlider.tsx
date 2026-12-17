import { useEffect, useState } from "react";
import { MIN_VIDEO_DURATION_SEC } from "@media-share/shared";
import {
  clampTrimRange,
  formatDurationSec,
  formatSecondsInputValue,
  parseDecimalSeconds,
  roundSeconds,
} from "../utils/mediaLimits";

interface TrimRangeSliderProps {
  totalDurationSec: number;
  roomMaxClipSec: number;
  startSec: number;
  endSec: number;
  onChange: (nextStartSec: number, nextEndSec: number) => void;
  onScrubPreview?: (timeSec: number) => void;
}

const FLOAT_EPSILON = 1e-6;

export function TrimRangeSlider({
  totalDurationSec,
  roomMaxClipSec,
  startSec,
  endSec,
  onChange,
  onScrubPreview,
}: TrimRangeSliderProps) {
  const safeTotal = Math.max(
    MIN_VIDEO_DURATION_SEC,
    Number.isFinite(totalDurationSec) && totalDurationSec > 0
      ? roundSeconds(totalDurationSec)
      : roomMaxClipSec,
  );

  const clamped = clampTrimRange(startSec, endSec, roomMaxClipSec, safeTotal);
  const startPercent = Math.min(100, Math.max(0, (clamped.startSec / safeTotal) * 100));
  const endPercent = Math.min(100, Math.max(startPercent, (clamped.endSec / safeTotal) * 100));

  const [editingField, setEditingField] = useState<"start" | "end" | null>(null);
  const [startDraft, setStartDraft] = useState(() =>
    formatSecondsInputValue(clamped.startSec),
  );
  const [endDraft, setEndDraft] = useState(() =>
    formatSecondsInputValue(clamped.endSec),
  );

  useEffect(() => {
    if (editingField !== "start") {
      setStartDraft(formatSecondsInputValue(clamped.startSec));
    }
    if (editingField !== "end") {
      setEndDraft(formatSecondsInputValue(clamped.endSec));
    }
  }, [clamped.startSec, clamped.endSec, editingField]);

  function handleStartChange(nextStartRaw: number) {
    let nextEnd = clamped.endSec;
    if (nextEnd - nextStartRaw + FLOAT_EPSILON < MIN_VIDEO_DURATION_SEC) {
      nextEnd = nextStartRaw + MIN_VIDEO_DURATION_SEC;
    } else if (nextEnd - nextStartRaw - FLOAT_EPSILON > clamped.maxAllowedDurationSec) {
      nextEnd = nextStartRaw + clamped.maxAllowedDurationSec;
    }
    const next = clampTrimRange(nextStartRaw, nextEnd, roomMaxClipSec, safeTotal);
    onChange(next.startSec, next.endSec);
    onScrubPreview?.(next.startSec);
  }

  function handleEndChange(nextEndRaw: number) {
    let nextStart = clamped.startSec;
    if (nextEndRaw - nextStart + FLOAT_EPSILON < MIN_VIDEO_DURATION_SEC) {
      nextStart = Math.max(0, nextEndRaw - MIN_VIDEO_DURATION_SEC);
    } else if (nextEndRaw - nextStart - FLOAT_EPSILON > clamped.maxAllowedDurationSec) {
      nextStart = Math.max(0, nextEndRaw - clamped.maxAllowedDurationSec);
    }
    const next = clampTrimRange(nextStart, nextEndRaw, roomMaxClipSec, safeTotal);
    onChange(next.startSec, next.endSec);
    onScrubPreview?.(next.endSec);
  }

  function handleStartInputChange(raw: string) {
    setStartDraft(raw);
    const parsed = parseDecimalSeconds(raw);
    if (
      parsed !== null &&
      parsed >= 0 &&
      parsed <= clamped.endSec - MIN_VIDEO_DURATION_SEC + FLOAT_EPSILON &&
      clamped.endSec - parsed <= clamped.maxAllowedDurationSec + FLOAT_EPSILON
    ) {
      handleStartChange(parsed);
    }
  }

  function handleEndInputChange(raw: string) {
    setEndDraft(raw);
    const parsed = parseDecimalSeconds(raw);
    if (
      parsed !== null &&
      parsed >= clamped.startSec + MIN_VIDEO_DURATION_SEC - FLOAT_EPSILON &&
      parsed <= safeTotal + FLOAT_EPSILON &&
      parsed - clamped.startSec <= clamped.maxAllowedDurationSec + FLOAT_EPSILON
    ) {
      handleEndChange(parsed);
    }
  }

  function commitStartDraft() {
    const parsed = parseDecimalSeconds(startDraft);
    if (parsed !== null) {
      handleStartChange(parsed);
    } else {
      setStartDraft(formatSecondsInputValue(clamped.startSec));
    }
    setEditingField(null);
  }

  function commitEndDraft() {
    const parsed = parseDecimalSeconds(endDraft);
    if (parsed !== null) {
      handleEndChange(parsed);
    } else {
      setEndDraft(formatSecondsInputValue(clamped.endSec));
    }
    setEditingField(null);
  }

  const maxStartBound = Math.max(
    clamped.startSec,
    roundSeconds(Math.max(0, safeTotal - MIN_VIDEO_DURATION_SEC)),
  );
  const minEndBound = Math.min(clamped.endSec, MIN_VIDEO_DURATION_SEC);
  const maxEndBound = Math.max(clamped.endSec, roundSeconds(safeTotal));

  return (
    <div className="trim-box">
      <div className="trim-header">
        <span>Przycinanie wideo (Trim)</span>
        <span className="aero-pill">
          {formatDurationSec(clamped.durationSec)} / maks. {clamped.maxAllowedDurationSec}s
        </span>
      </div>

      <div className="trim-track-wrap">
        <div className="trim-track-bg" />
        <div
          className="trim-track-fill"
          style={{
            left: `${startPercent}%`,
            width: `${Math.max(2, endPercent - startPercent)}%`,
          }}
        />
        <input
          type="range"
          aria-label="Początek klipu (sekundy)"
          className="trim-range-input"
          min={0}
          max={safeTotal}
          step={0.1}
          value={clamped.startSec}
          onChange={(e) => handleStartChange(Number(e.target.value))}
          style={{ zIndex: clamped.startSec > safeTotal * 0.8 ? 4 : 2 }}
        />
        <input
          type="range"
          aria-label="Koniec klipu (sekundy)"
          className="trim-range-input"
          min={0}
          max={safeTotal}
          step={0.1}
          value={clamped.endSec}
          onChange={(e) => handleEndChange(Number(e.target.value))}
          style={{ zIndex: 3 }}
        />
      </div>

      <div className="trim-numeric-row">
        <label className="trim-num-field">
          Start (s):
          <input
            type="number"
            className="aero-input"
            min={0}
            max={maxStartBound}
            step="any"
            inputMode="decimal"
            value={startDraft}
            onFocus={() => setEditingField("start")}
            onChange={(e) => handleStartInputChange(e.target.value)}
            onBlur={commitStartDraft}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commitStartDraft();
                e.currentTarget.blur();
              }
            }}
          />
        </label>

        <span className="queue-sub">
          Całość: {formatDurationSec(safeTotal)}
        </span>

        <label className="trim-num-field">
          Koniec (s):
          <input
            type="number"
            className="aero-input"
            min={minEndBound}
            max={maxEndBound}
            step="any"
            inputMode="decimal"
            value={endDraft}
            onFocus={() => setEditingField("end")}
            onChange={(e) => handleEndInputChange(e.target.value)}
            onBlur={commitEndDraft}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commitEndDraft();
                e.currentTarget.blur();
              }
            }}
          />
        </label>
      </div>
    </div>
  );
}
