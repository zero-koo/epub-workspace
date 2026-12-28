/** 단위 테스트에서 서버 대신 답하는 Convex 클라이언트와, 그 위에 화면을 그리는 법. */

import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { ConvexProvider, type ConvexReactClient } from "convex/react";
import { type FunctionReference, getFunctionName } from "convex/server";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { vi } from "vitest";

/** 구독한 질의의 답. `Error` 면 실패고, 함수면 인자를 받아 답한다. */
type Answers = Record<string, unknown>;

export class FakeConvex {
  readonly calls: { name: string; args: unknown }[] = [];
  /** mutation 과 action 이 하는 일. 이름은 `exports:begin` 꼴이다. */
  readonly handlers: Record<string, (args: never) => Promise<unknown>> = {};
  /** 서버에 있는 답. 구독을 새로 시작할 때 읽는다. */
  readonly server: Answers;
  /** 구독하는 쪽이 받은 답. 진짜처럼 구독이 모두 끊길 때까지 남는다. */
  readonly #received: Answers = {};
  readonly #subscribers: Record<string, number> = {};
  readonly #listeners = new Set<() => void>();

  constructor(answers: Answers = {}) {
    this.server = answers;
  }

  /** 서버의 답이 바뀌어 구독하는 쪽에 알린다. */
  readonly reply = async (answers: Answers) =>
    await settle(() => {
      Object.assign(this.server, answers);
      Object.assign(this.#received, answers);
      for (const listener of [...this.#listeners]) {
        listener();
      }
    });

  readonly #call = async (ref: FunctionReference<"action" | "mutation">, args: unknown) => {
    const name = getFunctionName(ref);
    this.calls.push({ name, args });
    return await this.handlers[name]?.(args as never);
  };

  readonly client = {
    watchQuery: (ref: FunctionReference<"query">, args: unknown) => {
      const name = getFunctionName(ref);
      return {
        onUpdate: (listener: () => void) => {
          const count = this.#subscribers[name] ?? 0;
          if (count === 0) {
            this.#received[name] = this.server[name];
          }
          this.#subscribers[name] = count + 1;
          this.#listeners.add(listener);
          return () => {
            this.#subscribers[name] = (this.#subscribers[name] ?? 0) - 1;
            this.#listeners.delete(listener);
          };
        },
        localQueryResult: () => {
          const answer = this.#received[name];
          if (answer instanceof Error) {
            throw answer;
          }
          return typeof answer === "function" ? answer(args) : answer;
        },
        journal: () => undefined,
      };
    },
    mutation: this.#call,
    action: this.#call,
  } as unknown as ConvexReactClient;
}

let root: Root | undefined;

/** 한 가지를 하고 화면이 다 바뀔 때까지 기다린다. */
export const settle = async (step: () => void = () => undefined) =>
  await Promise.resolve(act(async () => step()));

export async function show({ client }: FakeConvex, screen: ReactNode): Promise<void> {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("scrollTo", vi.fn());
  // jsdom 에 없다.
  Element.prototype.checkVisibility = function isShown() {
    return this.isConnected;
  };
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => <ConvexProvider client={client}>{screen}</ConvexProvider>,
    }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  const host = document.createElement("div");
  document.body.replaceChildren(host);
  root = createRoot(host);
  await settle(() => root?.render(<RouterProvider router={router as never} />));
}

export const close = async () => await settle(() => root?.unmount());

export const text = () => document.body.textContent;

export function control(role: string, label: string): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>(role)].find(
    ({ textContent, ariaLabel }) => (ariaLabel ?? textContent) === label,
  );
  if (found === undefined) {
    throw new Error(`「${label}」 이 없다`);
  }
  return found;
}

export const press = async (label: string) =>
  await settle(() => control("button, a", label).click());
