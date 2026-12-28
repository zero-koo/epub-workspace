import { ConvexError } from "convex/values";

const TRIES = 3;
const AGAIN_MS = 1000;

export const wait = async (ms: number): Promise<void> =>
  await new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 서버가 이유를 말하지 않은 실패면 쉬었다가 다시 부른다. 여러 번 불러도 안전한 action 에만 쓴다.
 *
 * 배포 전체의 쓰기 한도에 걸리거나(docs/ARCHITECTURE.md §14 D25) 도는 중에 연결이 끊기면 Convex 는 mutation 만 스스로
 * 다시 보낸다.
 */
export async function insist<Answer>(call: () => Promise<Answer>): Promise<Answer> {
  for (let tries = 1; ; tries++) {
    // biome-ignore-start lint/performance/noAwaitInLoops: 앞의 부르기가 실패한 뒤에 다시 부른다
    try {
      return await call();
    } catch (error) {
      if (error instanceof ConvexError || tries === TRIES) {
        throw error;
      }
    }
    await wait(tries * AGAIN_MS);
    // biome-ignore-end lint/performance/noAwaitInLoops: 위에서 연 것을 닫는다
  }
}
