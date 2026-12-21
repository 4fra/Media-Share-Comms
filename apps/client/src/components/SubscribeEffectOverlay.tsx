import { useEffect, useRef } from "react";
import subscribeEffectUrl from "../assets/sounds/subscribe-effect.apng";

export interface SubscribeEffectOverlayProps {
  onDone: () => void;
}

export function SubscribeEffectOverlay({ onDone }: SubscribeEffectOverlayProps) {
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useEffect(() => {
    const timer = window.setTimeout(() => {
      onDoneRef.current();
    }, 4950);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div className="hw-subscribe-fx" aria-hidden="true">
      <img src={subscribeEffectUrl} alt="" draggable={false} />
    </div>
  );
}
