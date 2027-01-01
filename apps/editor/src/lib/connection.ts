import type { ConvexReactClient } from "convex/react";

/** WebSocket 은 끊긴 것을 늦게 안다. 브라우저가 먼저 아는 때가 있다. */
export const isOnline = (convex: ConvexReactClient): boolean =>
  navigator.onLine && convex.connectionState().isWebSocketConnected;
