import { useQueries } from "convex/react";
import {
  type FunctionArgs,
  type FunctionReference,
  type FunctionReturnType,
  getFunctionName,
  makeFunctionReference,
} from "convex/server";
import { useEffect, useMemo, useState } from "react";
import { errorCode } from "../../lib/messages.js";

export interface Live<Value> {
  /** 아직 오지 않았으면 `undefined` 다. */
  value: Value | undefined;
  hasFailed: boolean;
  retry: () => void;
}

/**
 * 오류를 던지지 않는 구독. `useKeptQuery` 처럼 로그인이 풀리면 마지막 값을 두고, 다른 실패는 `hasFailed` 로 알린다. 창
 * 하나가 실패해도 뒤의 원고는 남아야 한다.
 *
 * 인자가 바뀌어도 마지막 값을 지우지 않는다. 다른 것을 물으려면 부르는 부품의 `key` 를 바꾼다.
 */
export function useLiveQuery<Query extends FunctionReference<"query">>(
  query: Query,
  args: FunctionArgs<Query>,
): Live<FunctionReturnType<Query>> {
  // Convex 는 실패한 답을 구독이 모두 끊길 때까지 그대로 준다. 한 번 끊었다가 다시 묻는다.
  const [isCut, setIsCut] = useState(false);
  // `api.…` 와 인자는 그릴 때마다 새 객체다. 그대로 주면 `useQueries` 가 끝없이 다시 구독한다.
  const name = getFunctionName(query);
  const argsKey = JSON.stringify(args);
  const queries = useMemo(() => {
    const latest = { query: makeFunctionReference<"query">(name), args: JSON.parse(argsKey) };
    return isCut ? {} : { latest };
  }, [name, argsKey, isCut]);
  const { latest } = useQueries(queries);
  const [kept, setKept] = useState<FunctionReturnType<Query> | undefined>();
  useEffect(() => {
    if (isCut) {
      setIsCut(false);
    }
  }, [isCut]);

  const hasAnswer = latest !== undefined && !(latest instanceof Error);
  if (hasAnswer && latest !== kept) {
    setKept(latest);
  }
  return {
    value: hasAnswer ? latest : kept,
    hasFailed: latest instanceof Error && errorCode(latest) !== "unauthenticated",
    retry: () => setIsCut(true),
  };
}
