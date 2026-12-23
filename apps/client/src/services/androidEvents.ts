type EventListener = (payload: unknown) => void;

const listenersByChannel = new Map<string, Set<EventListener>>();

function ensureEventDispatcher(): void {
  if (typeof window === "undefined") {
    return;
  }
  window.__MSC_ANDROID_EVENT__ = (channel: string, payload: unknown) => {
    const listeners = listenersByChannel.get(channel);
    if (!listeners) {
      return;
    }
    for (const listener of listeners) {
      try {
        listener(payload);
      } catch (err) {
        console.error(`[androidEvents] Listener error on "${channel}":`, err);
      }
    }
  };
}

export function subscribeAndroidEvent<T>(
  channel: string,
  handler: (payload: T) => void,
  onReady?: () => void,
): () => void {
  ensureEventDispatcher();
  let set = listenersByChannel.get(channel);
  if (!set) {
    set = new Set();
    listenersByChannel.set(channel, set);
  }
  const wrapped: EventListener = (payload) => {
    handler(payload as T);
  };
  set.add(wrapped);
  if (
    channel === "overlay:command" ||
    channel === "chat_overlay:message" ||
    channel === "toast_overlay:push" ||
    channel === "subscribe_overlay:trigger"
  ) {
    window.__MSC_OVERLAY_HOST__?.onOverlayReady?.();
  }
  onReady?.();
  return () => {
    const current = listenersByChannel.get(channel);
    if (!current) {
      return;
    }
    current.delete(wrapped);
    if (current.size === 0) {
      listenersByChannel.delete(channel);
    }
  };
}
