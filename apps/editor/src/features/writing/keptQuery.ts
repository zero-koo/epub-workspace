import { useQueries } from "convex/react";
import {
  type FunctionArgs,
  type FunctionReference,
  type FunctionReturnType,
  getFunctionName,
  makeFunctionReference,
} from "convex/server";
import { useMemo, useState } from "react";
import { errorCode } from "../../lib/messages.js";

/**
 * `useQuery` 와 같지만 로그인이 풀리면 마지막 값을 그대로 준다. `useQuery` 는 오류를 던져, 쓰던 원고가 화면에서
 * 사라진다(docs/SCREENS.md §4).
 */
export function useKeptQuery<Query extends FunctionReference<"query">>(
  query: Query,
  args: FunctionArgs<Query>,
): FunctionReturnType<Query> | undefined {
  // `api.…` 와 인자는 그릴 때마다 새 객체다. 그대로 주면 `useQueries` 가 끝없이 다시 구독한다.
  const name = getFunctionName(query);
  const argsKey = JSON.stringify(args);
  const queries = useMemo(
    () => ({ latest: { query: makeFunctionReference<"query">(name), args: JSON.parse(argsKey) } }),
    [name, argsKey],
  );
  const { latest } = useQueries(queries);
  const [kept, setKept] = useState<FunctionReturnType<Query> | undefined>();
  if (latest instanceof Error) {
    if (errorCode(latest) !== "unauthenticated") {
      throw latest;
    }
    return kept;
  }
  if (latest !== undefined && latest !== kept) {
    setKept(latest);
  }
  return latest ?? kept;
}
