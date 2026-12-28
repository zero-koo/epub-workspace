import type { Page } from "@playwright/test";

interface ClientMessage {
  type: string;
  udfPath?: string;
  requestId?: number;
  modifications?: { type: string; queryId: number; udfPath?: string }[];
}
interface ServerMessage {
  type: string;
  modifications?: { type: string; queryId: number }[];
}

export interface Failure {
  /** 다음 물음부터 서버가 제대로 답한다. */
  repair: () => void;
}

/**
 * 질의나 뮤테이션 하나(`projects:list`)가 서버에서 터진 것처럼 답한다. 페이지를 열기 전에 부른다. 뮤테이션은 서버에
 * 닿지 않는다.
 */
export async function failFunction(page: Page, name: string): Promise<Failure> {
  let isFailing = true;
  await page.routeWebSocket(/\/sync$/u, (socket) => {
    const server = socket.connectToServer();
    const queries = new Set<number>();
    socket.onMessage((message) => {
      const sent = JSON.parse(String(message)) as ClientMessage;
      for (const { type, queryId, udfPath } of sent.modifications ?? []) {
        if (type === "Add" && udfPath === name) {
          queries.add(queryId);
        }
      }
      if (isFailing && sent.type === "Mutation" && sent.udfPath === name) {
        const { requestId } = sent;
        const answer = { type: "MutationResponse", requestId, success: false, logLines: [] };
        socket.send(JSON.stringify({ ...answer, result: "Server Error" }));
      } else {
        server.send(message);
      }
    });
    server.onMessage((message) => {
      const received = JSON.parse(String(message)) as ServerMessage;
      if (!isFailing || received.type !== "Transition") {
        socket.send(message);
        return;
      }
      const modifications = received.modifications?.map((change) =>
        change.type === "QueryUpdated" && queries.has(change.queryId)
          ? {
              type: "QueryFailed",
              queryId: change.queryId,
              errorMessage: "Server Error",
              logLines: [],
              journal: null,
            }
          : change,
      );
      socket.send(JSON.stringify({ ...received, modifications }));
    });
  });
  return {
    repair: () => {
      isFailing = false;
    },
  };
}
