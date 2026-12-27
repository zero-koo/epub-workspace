// biome-ignore-all lint/correctness/noNodejsModules: 작업자는 Node 에서 돈다(ADR-0021).
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

// 켠 뒤에 만든 컨텍스트에만 `gc` 가 있다.
setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;

/**
 * 버린 객체의 메모리를 바로 돌려받는다. 스스로 돌게 두면 책을 읽고 버린 1 GB 남짓이 그대로 있는 채로 정화 스레드가 제 힙을
 * 채워, 함께 2 GB 를 넘는다.
 */
export const collectGarbage = (): void => gc();
