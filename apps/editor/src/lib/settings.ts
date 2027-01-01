/** 이 기기에만 남는 설정(docs/SCREENS.md §17). 화면색은 첫 그림보다 먼저 정해야 해서 `src/theme.ts` 에 있다. */

import { useMemo, useSyncExternalStore } from "react";

interface Setting<Value extends string> {
  key: string;
  /** 앞의 것이 기본값이다. */
  values: readonly [Value, ...Value[]];
}

/** 집필 화면의 미리보기. */
export const PREVIEW: Setting<"off" | "on"> = { key: "preview", values: ["off", "on"] };

/** 원고 글꼴. 내보낸 책은 바뀌지 않는다(docs/SCREENS.md §2.4). */
export const MANUSCRIPT_FONT: Setting<"sans" | "serif"> = {
  key: "manuscriptFont",
  values: ["sans", "serif"],
};

const listeners = new Set<() => void>();
/** `localStorage` 를 쓸 수 없으면 이 탭에서만 남는다. */
const unsaved = new Map<string, string>();

function read(key: string): string | null {
  const value = unsaved.get(key);
  if (value !== undefined) {
    return value;
  }
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
    unsaved.delete(key);
  } catch {
    unsaved.set(key, value);
  }
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 설정의 지금 값과 바꾸는 함수. 같은 설정을 쓰는 자리가 모두 함께 바뀐다. */
export function useSetting<Value extends string>({
  key,
  values,
}: Setting<Value>): [Value, (value: Value) => void] {
  const [fallback] = values;
  const current = useSyncExternalStore(
    subscribe,
    () => values.find((value) => value === read(key)) ?? fallback,
    () => fallback,
  );
  return [current, (value) => write(key, value)];
}

const lastChapterKey = (projectId: string): string => `lastChapter:${projectId}`;

/** 이 기기에서 그 책의 마지막으로 연 챕터. 지워졌을 수 있다. */
export const lastChapterOf = (projectId: string): string | null => read(lastChapterKey(projectId));

export const rememberChapter = (projectId: string, chapterId: string): void =>
  write(lastChapterKey(projectId), chapterId);

const collapsedPartsKey = (projectId: string): string => `collapsedParts:${projectId}`;

/** 이 기기에서 접어 둔 부. 없어진 부의 id 도 남아 있을 수 있다. */
export function useCollapsedParts(
  projectId: string,
): [ReadonlySet<string>, (partIds: Iterable<string>) => void] {
  const key = collapsedPartsKey(projectId);
  const stored = useSyncExternalStore(
    subscribe,
    () => read(key) ?? "",
    () => "",
  );
  const partIds = useMemo(() => new Set(stored.split(" ").filter(Boolean)), [stored]);
  return [partIds, (next) => write(key, [...next].join(" "))];
}
