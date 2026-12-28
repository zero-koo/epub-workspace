import { useQueries } from "convex/react";
import {
  type FunctionArgs,
  type FunctionReference,
  type FunctionReturnType,
  getFunctionName,
  makeFunctionReference,
} from "convex/server";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { errorCode } from "./messages.js";

export interface Live<Value> {
  /** 마지막으로 받은 값. 나중에 실패해도 남는다. 아직 오지 않았으면 `undefined` 다. */
  value: Value | undefined;
  /** 지금 받지 못하는 까닭. 로그인이 풀린 것은 돌아올 수 있으니 실패로 치지 않는다. */
  error: Error | null;
  retry: () => void;
}

/**
 * 끊어 둔 구독. Convex 는 같은 질의의 구독이 모두 끊길 때까지 실패한 답을 그대로 준다. 창과 위 막대의 점처럼 여러 곳이 같은
 * 질의를 구독하므로 함께 끊었다가 다시 묻는다.
 */
const cut = new Set<string>();
const idOf = (name: string, key: string): string => `${name} ${key}`;
const listeners = new Set<() => void>();

function setCut(id: string, isCut: boolean): void {
  if (isCut) {
    cut.add(id);
  } else {
    cut.delete(id);
  }
  for (const listener of listeners) {
    listener();
  }
}

function subscribeToCuts(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * 같은 질의를 인자마다 하나씩 구독하고 받은 순서대로 답한다. 오류를 던지지 않는다. 던지면 부품 하나의 실패로 쓰던 원고까지
 * 화면에서 사라진다(docs/SCREENS.md §4). 값 없이는 그릴 것이 없는 화면만 `valueOrThrow` 로 꺼낸다.
 */
export function useLiveQueries<Query extends FunctionReference<"query">>(
  query: Query,
  argsList: readonly FunctionArgs<Query>[],
): Live<FunctionReturnType<Query>>[] {
  // `api.…` 와 인자는 그릴 때마다 새 객체다. 그대로 주면 `useQueries` 가 끝없이 다시 구독하므로 글자로 견준다.
  const name = getFunctionName(query);
  const keys = argsList.map((args) => JSON.stringify(args));
  const joined = JSON.stringify(keys);
  const joinedCut = useSyncExternalStore(subscribeToCuts, () =>
    JSON.stringify(keys.filter((key) => cut.has(idOf(name, key)))),
  );
  const queries = useMemo(() => {
    const cutKeys: string[] = JSON.parse(joinedCut);
    const asked = (JSON.parse(joined) as string[]).filter((key) => !cutKeys.includes(key));
    const reference = makeFunctionReference<"query">(name);
    return Object.fromEntries(
      asked.map((key) => [key, { query: reference, args: JSON.parse(key) }]),
    );
  }, [name, joined, joinedCut]);
  const results: Record<string, unknown> = useQueries(queries);
  useEffect(() => {
    for (const key of JSON.parse(joinedCut) as string[]) {
      setCut(idOf(name, key), false);
    }
  }, [name, joinedCut]);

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
    const isError = result instanceof Error;
    return {
      value: (isError ? undefined : result) ?? kept.get(key),
      error: isError && errorCode(result) !== "unauthenticated" ? result : null,
      retry: () => setCut(idOf(name, key), true),
    };
  });
}

export function useLiveQuery<Query extends FunctionReference<"query">>(
  query: Query,
  args: FunctionArgs<Query>,
): Live<FunctionReturnType<Query>> {
  const [live] = useLiveQueries(query, [args]);
  return live as Live<FunctionReturnType<Query>>;
}

/** 실패를 화면의 오류 경계(`BookError`, `NotLoaded`)에 맡긴다. */
export function valueOrThrow<Value>({ value, error }: Live<Value>): Value | undefined {
  if (error !== null) {
    throw error;
  }
  return value;
}
