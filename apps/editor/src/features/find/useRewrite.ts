import { useConvex } from "convex/react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { BookSession } from "../../contracts.js";
import type { BookBodies } from "../writing/bookBodies.js";
import {
  type Changed,
  type Replacement,
  type RewriteResult,
  type RewriteRun,
  type RewriteTarget,
  replaceInBook,
  undoInBook,
} from "./rewrite.js";

type Task = "replace" | "undo";

export type Rewrite =
  | { kind: "idle" }
  | { kind: "running"; task: Task; finished: number; total: number; isStopping: boolean }
  | { kind: "ended"; task: Task; result: RewriteResult<Changed> };

export interface Rewriter {
  state: Rewrite;
  replace: (replacements: readonly Replacement[], replacement: string) => void;
  /** 방금 바꾼 것을 되돌린다. */
  undo: () => void;
  /** 하던 챕터까지만 한다. */
  stop: () => void;
  /** 끝난 일의 결과를 치운다. */
  dismiss: () => void;
}

const IDLE: Rewrite = { kind: "idle" };

/** 책 전체에서 바꾸는 일. 창을 닫아도 이어지고, 책을 떠나면 하던 챕터까지만 한다. */
export function useRewrite(
  book: BookSession,
  bodies: BookBodies,
  /** 일이 끝났다. 책을 떠난 뒤일 수 있다. */
  onEnd: (ended: Extract<Rewrite, { kind: "ended" }>) => void,
): Rewriter {
  const convex = useConvex();
  const [state, setState] = useState<Rewrite>(IDLE);
  const latest = useRef({ book, onEnd });
  const stopping = useRef({ isStopped: false });
  useLayoutEffect(() => {
    latest.current = { book, onEnd };
  }, [book, onEnd]);

  const isRunning = state.kind === "running";
  const stop = useEffectEvent(() => {
    stopping.current.isStopped = true;
  });
  useEffect(() => {
    if (!isRunning) {
      return;
    }
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    globalThis.addEventListener("beforeunload", ask);
    return () => {
      globalThis.removeEventListener("beforeunload", ask);
      stop();
    };
  }, [isRunning]);

  const run = async (
    task: Task,
    total: number,
    work: (target: RewriteTarget, how: RewriteRun) => Promise<RewriteResult<Changed>>,
  ) => {
    const signal = { isStopped: false };
    stopping.current = signal;
    setState({ kind: "running", task, finished: 0, total, isStopping: false });
    const result = await work(
      { convex, bodies, latestBook: () => latest.current.book },
      {
        onProgress: (finished) =>
          setState((now) => (now.kind === "running" ? { ...now, finished } : now)),
        isStopped: () => signal.isStopped,
      },
    );
    const ended = { kind: "ended", task, result } as const;
    setState(ended);
    latest.current.onEnd(ended);
    void bodies.refresh();
  };

  return {
    state,
    replace: (replacements, replacement) =>
      void run(
        "replace",
        replacements.length,
        async (target, how) => await replaceInBook(target, replacements, { ...how, replacement }),
      ),
    undo: () => {
      if (state.kind === "ended") {
        const { done } = state.result;
        void run("undo", done.length, async (target, how) => await undoInBook(target, done, how));
      }
    },
    stop: () => {
      stopping.current.isStopped = true;
      setState((now) => (now.kind === "running" ? { ...now, isStopping: true } : now));
    },
    dismiss: () => setState((now) => (now.kind === "ended" ? IDLE : now)),
  };
}
