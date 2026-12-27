import type { BrowserContext, WebSocketRoute } from "@playwright/test";

export interface Network {
  /** 요청과 이미 열린 WebSocket 을 모두 끊는다. 돌릴 때까지 다시 이어지지 않는다. */
  cut: () => Promise<void>;
  restore: () => Promise<void>;
}

/**
 * 네트워크를 끊을 수 있게 한다. 페이지를 열기 전에 부른다.
 *
 * `context.setOffline` 만으로는 모자란다. chromium 과 webkit 모두 이미 열린 WebSocket 을 끊지 않아 Convex 의 구독이
 * 그대로 산다.
 */
export async function controlNetwork(context: BrowserContext): Promise<Network> {
  const open = new Set<WebSocketRoute>();
  let outage: PromiseWithResolvers<void> | null = null;

  await context.routeWebSocket(/^wss?:/u, async (socket) => {
    // 끊긴 동안에는 「연결 중」에 머문다. 닫아 주면 브라우저가 잠깐 이어진 것으로 본다.
    await outage?.promise;
    open.add(socket);
    socket.connectToServer();
  });
  return {
    cut: async () => {
      outage ??= Promise.withResolvers();
      await context.setOffline(true);
      const sockets = [...open];
      open.clear();
      await Promise.all(sockets.map((socket) => socket.close()));
    },
    restore: async () => {
      await context.setOffline(false);
      outage?.resolve();
      outage = null;
    },
  };
}
