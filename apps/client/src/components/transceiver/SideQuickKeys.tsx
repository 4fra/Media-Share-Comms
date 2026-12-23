import { useEffect, useMemo, useRef, useState } from "react";
import type { QueueEntry, RoomSignalKind, RoomSummary } from "@media-share/shared";
import type { WsConnectionStatus } from "../../services/wsClient";
import { retroSounds } from "../../services/retroSounds";
import { pickRandomCallVariant, type CallVariant } from "../../utils/sideSignals";
import { selectLastPlayedEntry } from "../../utils/mediaLimits";
import { LedPip } from "../hardware/LedPip";

function ReplayIcon() {
  return (
    <svg
      className="hw-side-key-icon"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M13 8a5 5 0 1 1-1.6-3.7" />
      <path d="M13.2 2.6v3.2H10" />
    </svg>
  );
}

function BellIcon() {
  return (
    <svg
      className="hw-side-key-icon"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 6.4a4 4 0 0 0-8 0c0 4.2-1.7 5.2-1.7 5.2h11.4S12 10.6 12 6.4Z" />
      <path d="M6.4 13.2a1.8 1.8 0 0 0 3.2 0" />
    </svg>
  );
}

export interface SideQuickKeysProps {
  history: readonly QueueEntry[];
  onOpenPreview: (entry: QueueEntry) => void;
  activeRoom: RoomSummary | null;
  wsStatus: WsConnectionStatus;
  onSendRoomSignal: (kind: RoomSignalKind) => boolean;
  onTriggerSubscribe: () => void;
}

export function SideQuickKeys({
  history,
  onOpenPreview,
  activeRoom,
  wsStatus,
  onSendRoomSignal,
  onTriggerSubscribe,
}: SideQuickKeysProps) {
  const [replayDone, setReplayDone] = useState(false);
  const [ackCooling, setAckCooling] = useState(false);
  const [callCooling, setCallCooling] = useState(false);
  const replayTimerRef = useRef<number | null>(null);
  const ackTimerRef = useRef<number | null>(null);
  const callTimerRef = useRef<number | null>(null);
  const lastCallVariantRef = useRef<CallVariant | null>(null);

  useEffect(() => {
    return () => {
      if (replayTimerRef.current !== null) {
        window.clearTimeout(replayTimerRef.current);
      }
      if (ackTimerRef.current !== null) {
        window.clearTimeout(ackTimerRef.current);
      }
      if (callTimerRef.current !== null) {
        window.clearTimeout(callTimerRef.current);
      }
    };
  }, []);

  const lastPlayedEntry = useMemo(
    () => selectLastPlayedEntry(history),
    [history],
  );
  const replayDisabled = !activeRoom || !lastPlayedEntry;
  const replayTitle = !activeRoom
    ? "Dołącz do kanału, aby otworzyć podgląd"
    : !lastPlayedEntry
      ? "Brak ostatniego zagranego klipu w historii"
      : `Otwórz podgląd: ${lastPlayedEntry.media.title} (od ${lastPlayedEntry.media.sender.username})`;

  const sendQuickSignal = (signal: "ACK" | "CALL") => {
    if (!activeRoom || wsStatus !== "connected") {
      return;
    }
    if (signal === "ACK" && ackCooling) {
      return;
    }
    if (signal === "CALL" && callCooling) {
      return;
    }

    let kind: RoomSignalKind;
    if (signal === "ACK") {
      kind = "ack";
    } else {
      // Single CALL button plays a random one of the 3 ringtones (avoid immediate repeats).
      const variant = pickRandomCallVariant(lastCallVariantRef.current);
      lastCallVariantRef.current = variant;
      kind = variant === 1 ? "call1" : variant === 2 ? "call2" : "call3";
    }

    if (!onSendRoomSignal(kind)) {
      return;
    }
    if (signal === "ACK") {
      setAckCooling(true);
      ackTimerRef.current = window.setTimeout(() => {
        ackTimerRef.current = null;
        setAckCooling(false);
      }, 1500);
    } else {
      setCallCooling(true);
      callTimerRef.current = window.setTimeout(() => {
        callTimerRef.current = null;
        setCallCooling(false);
      }, 3000);
    }
  };

  return (
    <div className="hw-side-keys" aria-label="Szybkie klawisze radia">
      <button
        type="button"
        className="hw-side-key"
        disabled={replayDisabled}
        data-pressed={replayDone ? "true" : undefined}
        aria-label="Otwórz podgląd ostatniego zagranego klipu"
        title={replayTitle}
        onClick={() => {
          if (replayDisabled || !lastPlayedEntry) {
            return;
          }
          retroSounds.playClick();
          onOpenPreview(lastPlayedEntry);
          setReplayDone(true);
          if (replayTimerRef.current !== null) {
            window.clearTimeout(replayTimerRef.current);
          }
          replayTimerRef.current = window.setTimeout(() => {
            replayTimerRef.current = null;
            setReplayDone(false);
          }, 1500);
        }}
      >
        <LedPip
          state={replayDone ? "green" : "off"}
          label="Stan podglądu"
        />
        <ReplayIcon />
      </button>

      <button
        type="button"
        className="hw-side-key"
        disabled={!activeRoom || wsStatus !== "connected" || ackCooling}
        data-pressed={ackCooling ? "true" : undefined}
        aria-label="Potwierdź odbiór (ACK)"
        title={
          !activeRoom
            ? "Dołącz do kanału, aby nadać ACK"
            : wsStatus !== "connected"
              ? "Brak połączenia z kanałem"
              : ackCooling
                ? "ACK wysłane — odczekaj chwilę"
                : "Potwierdź odbiór — nadaj sygnał ACK"
        }
        onClick={() => sendQuickSignal("ACK")}
      >
        <LedPip
          state={ackCooling ? "amber" : "off"}
          pulse={ackCooling}
          label="Stan ACK"
        />
        <span className="hw-side-key-label">ACK</span>
      </button>

      <button
        type="button"
        className="hw-side-key hw-side-key--amber"
        disabled={!activeRoom || wsStatus !== "connected" || callCooling}
        data-pressed={callCooling ? "true" : undefined}
        aria-label="Wywołaj kanał (CALL — losowy dzwonek)"
        title={
          !activeRoom
            ? "Dołącz do kanału, aby nadać CALL"
            : wsStatus !== "connected"
              ? "Brak połączenia z kanałem"
              : callCooling
                ? "CALL nadany — odczekaj chwilę"
                : "Wywołaj kanał — losowy dzwonek (1 z 3)"
        }
        onClick={() => sendQuickSignal("CALL")}
      >
        <LedPip
          state={callCooling ? "amber" : "off"}
          pulse={callCooling}
          label="Stan CALL"
        />
        <span className="hw-side-key-label">CALL</span>
      </button>

      <button
        type="button"
        className="hw-side-key hw-side-key--red"
        aria-label="Subskrybuj (efekt wideo + dzwonek)"
        disabled={!activeRoom || wsStatus !== "connected"}
        title={
          !activeRoom
            ? "Dołącz do kanału, aby wysłać SUBSCRIBE"
            : wsStatus !== "connected"
              ? "Brak połączenia z kanałem"
              : "Subskrybuj — efekt na ekranie i dzwonek u wszystkich w pokoju"
        }
        onClick={() => {
          retroSounds.playClick();
          onTriggerSubscribe();
        }}
      >
        <BellIcon />
      </button>
    </div>
  );
}
