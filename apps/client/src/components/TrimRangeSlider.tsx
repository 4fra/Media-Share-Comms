import { MIN_VIDEO_DURATION_SEC } from "@media-share/shared";
import { clampTrimRange, formatDurationSec } from "../utils/mediaLimits";

interface TrimRangeSliderProps {
  totalDurationSec: number;
  roomMaxClipSec: number;
  startSec: number;
  endSec: number;
  onChange: (nextStartSec: number, nextEndSec: number) => void;
  onScrubPreview?: (timeSec: number) => void;
}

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
      ? totalDurationSec
      : roomMaxClipSec,
  );

  const clamped = clampTrimRange(startSec, endSec, roomMaxClipSec, safeTotal);
  const startPercent = Math.min(100, Math.max(0, (clamped.startSec / safeTotal) * 100));
  const endPercent = Math.min(100, Math.max(startPercent, (clamped.endSec / safeTotal) * 100));

  function handleStartChange(nextStartRaw: number) {
    let nextEnd = clamped.endSec;
    if (nextEnd - nextStartRaw < MIN_VIDEO_DURATION_SEC) {
      nextEnd = nextStartRaw + MIN_VIDEO_DURATION_SEC;
    } else if (nextEnd - nextStartRaw > clamped.maxAllowedDurationSec) {
      nextEnd = nextStartRaw + clamped.maxAllowedDurationSec;
    }
    const next = clampTrimRange(nextStartRaw, nextEnd, roomMaxClipSec, safeTotal);
    onChange(next.startSec, next.endSec);
    onScrubPreview?.(next.startSec);
  }

  function handleEndChange(nextEndRaw: number) {
    let nextStart = clamped.startSec;
    if (nextEndRaw - nextStart < MIN_VIDEO_DURATION_SEC) {
      nextStart = Math.max(0, nextEndRaw - MIN_VIDEO_DURATION_SEC);
    } else if (nextEndRaw - nextStart > clamped.maxAllowedDurationSec) {
      nextStart = Math.max(0, nextEndRaw - clamped.maxAllowedDurationSec);
    }
    const next = clampTrimRange(nextStart, nextEndRaw, roomMaxClipSec, safeTotal);
    onChange(next.startSec, next.endSec);
    onScrubPreview?.(next.endSec);
  }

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
            max={Math.max(0, Number((safeTotal - MIN_VIDEO_DURATION_SEC).toFixed(1)))}
            step={0.5}
            value={clamped.startSec}
            onChange={(e) => handleStartChange(Number(e.target.value))}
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
            min={MIN_VIDEO_DURATION_SEC}
            max={Number(safeTotal.toFixed(1))}
            step={0.5}
            value={clamped.endSec}
            onChange={(e) => handleEndChange(Number(e.target.value))}
          />
        </label>
      </div>
    </div>
  );
}
