import { useQueries } from "convex/react";
import {
  type FunctionArgs,
  type FunctionReference,
  type FunctionReturnType,
  getFunctionName,
  makeFunctionReference,
} from "convex/server";
import { useMemo, useState } from "react";
import { type ErrorCode, errorCode } from "../../lib/messages.js";

export type Answer<Value> =
  | { kind: "loading" }
  | { kind: "ready"; value: Value }
  /** 서버가 코드를 주지 않았으면 `null` 이다. */
  | { kind: "error"; code: ErrorCode | null };

const LOADING: Answer<never> = { kind: "loading" };

/**
 * 같은 질의를 인자마다 하나씩 구독하고 받은 순서대로 답한다. 오류를 던지지 않는다. 로그인이 풀리면 마지막 값을 그대로
 * 준다. 던지면 쓰던 원고까지 화면에서 사라진다(docs/SCREENS.md §4).
 */
export function useAnswers<Query extends FunctionReference<"query">>(
  query: Query,
  argsList: readonly FunctionArgs<Query>[],
): Answer<FunctionReturnType<Query>>[] {
  // `api.…` 와 인자는 그릴 때마다 새 객체다. 그대로 주면 `useQueries` 가 끝없이 다시 구독한다.
  const name = getFunctionName(query);
  const keys = argsList.map((args) => JSON.stringify(args));
  const joined = JSON.stringify(keys);
  const queries = useMemo(
    () =>
      Object.fromEntries(
        (JSON.parse(joined) as string[]).map((key) => [
          key,
          { query: makeFunctionReference<"query">(name), args: JSON.parse(key) },
        ]),
      ),
    [name, joined],
  );
  const results: Record<string, unknown> = useQueries(queries);

  const [kept, setKept] = useState<ReadonlyMap<string, unknown>>(new Map());
  const fresh = keys.filter((key) => {
    const result = results[key];
    return result !== undefined && !(result instanceof Error) && kept.get(key) !== result;
  });
  if (fresh.length > 0) {
    setKept(new Map([...kept, ...fresh.map((key) => [key, results[key]] as const)]));
  }

  return keys.map((key) => {
    const result = results[key];
    if (result === undefined) {
      return LOADING;
    }
    if (!(result instanceof Error)) {
      return { kind: "ready", value: result };
    }
    const code = errorCode(result);
    if (code !== "unauthenticated") {
      return { kind: "error", code };
    }
    return kept.has(key) ? { kind: "ready", value: kept.get(key) } : LOADING;
  });
}
