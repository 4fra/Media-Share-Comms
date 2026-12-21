import { useEffect, useMemo, useRef, useState } from "react";
import type { QueueEntry, RoomSummary } from "@media-share/shared";
import type { WsConnectionStatus } from "../../services/wsClient";
import { retroSounds } from "../../services/retroSounds";
import { selectLastPlayedEntry } from "../../utils/mediaLimits";
import { LedPip } from "../hardware/LedPip";

export interface SideQuickKeysProps {
  history: readonly QueueEntry[];
  replayingId: string | null;
  onReplayHistoryItem: (
    entry: QueueEntry,
  ) => void | Promise<boolean>;
  activeRoom: RoomSummary | null;
  wsStatus: WsConnectionStatus;
  onSendRoomSignal: (kind: "ack" | "call") => boolean;
}

export function SideQuickKeys({
  history,
  replayingId,
  onReplayHistoryItem,
  activeRoom,
  wsStatus,
  onSendRoomSignal,
}: SideQuickKeysProps) {
  const [replayState, setReplayState] = useState<"idle" | "busy" | "done">(
    "idle",
  );
  const [ackCooling, setAckCooling] = useState(false);
  const [callCooling, setCallCooling] = useState(false);
  const replayTimerRef = useRef<number | null>(null);
  const ackTimerRef = useRef<number | null>(null);
  const callTimerRef = useRef<number | null>(null);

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
  const replayInProgress =
    replayState === "busy" ||
    (replayingId !== null && replayState !== "done");
  const replayVisibleState =
    replayState === "done"
      ? "done"
      : replayInProgress
        ? "busy"
        : "idle";
  const replayBusy = replayVisibleState !== "idle";
  const replayDisabled = !activeRoom || !lastPlayedEntry || replayBusy;
  const replayTitle = !activeRoom
    ? "Dołącz do kanału, aby odtwarzać ponownie"
    : !lastPlayedEntry
      ? "Brak ostatniego zagranego klipu w historii"
      : replayVisibleState === "busy"
        ? "Dodawanie do kolejki..."
        : replayVisibleState === "done"
          ? "Klip ponownie dodany do kolejki"
          : `Odtwórz ponownie: ${lastPlayedEntry.media.title} (od ${lastPlayedEntry.media.sender.username})`;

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
    if (!onSendRoomSignal(signal === "ACK" ? "ack" : "call")) {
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
        data-pressed={replayBusy ? "true" : undefined}
        aria-label="Odtwórz ponownie ostatni zagrany klip"
        title={replayTitle}
        onClick={() => {
          if (replayDisabled || !lastPlayedEntry) {
            return;
          }
          retroSounds.playClick();
          if (replayTimerRef.current !== null) {
            window.clearTimeout(replayTimerRef.current);
            replayTimerRef.current = null;
          }
          setReplayState("busy");
          void Promise.resolve(onReplayHistoryItem(lastPlayedEntry)).then(
            (ok) => {
              if (ok === false) {
                setReplayState("idle");
                return;
              }
              setReplayState("done");
              replayTimerRef.current = window.setTimeout(() => {
                replayTimerRef.current = null;
                setReplayState("idle");
              }, 2000);
            },
          );
        }}
      >
        <LedPip
          state={
            replayVisibleState === "done"
              ? "green"
              : replayVisibleState === "busy"
                ? "amber"
                : "off"
          }
          label="Stan replay"
        />
        <span className="hw-side-key-glyph" aria-hidden="true">
          ↻
        </span>
        <span className="hw-side-key-label">
          {replayVisibleState === "done"
            ? "OK"
            : replayVisibleState === "busy"
              ? "WYSYŁ."
              : "OSTATNI"}
        </span>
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
        <span className="hw-side-key-label">
          {ackCooling ? "ACK ✓" : "ACK"}
        </span>
      </button>

      <button
        type="button"
        className="hw-side-key hw-side-key--amber"
        disabled={!activeRoom || wsStatus !== "connected" || callCooling}
        data-pressed={callCooling ? "true" : undefined}
        aria-label="Wywołaj kanał (CALL)"
        title={
          !activeRoom
            ? "Dołącz do kanału, aby nadać CALL"
            : wsStatus !== "connected"
              ? "Brak połączenia z kanałem"
              : callCooling
                ? "CALL nadany — odczekaj chwilę"
                : "Wywołaj kanał — nadaj sygnał CALL"
        }
        onClick={() => sendQuickSignal("CALL")}
      >
        <LedPip
          state={callCooling ? "amber" : "off"}
          pulse={callCooling}
          label="Stan CALL"
        />
        <span className="hw-side-key-label">
          {callCooling ? "CALL ✓" : "CALL"}
        </span>
      </button>
    </div>
  );
}
