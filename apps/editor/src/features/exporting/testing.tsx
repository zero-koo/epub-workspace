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

/** 구독한 질의의 답. `Error` 면 실패다. */
type Answers = Record<string, unknown>;

export class FakeConvex {
  readonly calls: { name: string; args: unknown }[] = [];
  /** mutation 과 action 이 하는 일. 이름은 `exports:begin` 꼴이다. */
  readonly handlers: Record<string, () => Promise<unknown>> = {};
  /** 구독을 시작한 횟수. */
  readonly subscriptions: Record<string, number> = {};
  #answers: Answers;
  readonly #listeners = new Set<() => void>();

  constructor(answers: Answers = {}) {
    this.#answers = answers;
  }

  readonly reply = async (answers: Answers) =>
    await settle(() => {
      this.#answers = { ...this.#answers, ...answers };
      for (const listener of [...this.#listeners]) {
        listener();
      }
    });

  readonly #call = async (ref: FunctionReference<"action" | "mutation">, args: unknown) => {
    const name = getFunctionName(ref);
    this.calls.push({ name, args });
    return await this.handlers[name]?.();
  };

  readonly client = {
    watchQuery: (ref: FunctionReference<"query">) => {
      const name = getFunctionName(ref);
      return {
        onUpdate: (listener: () => void) => {
          this.subscriptions[name] = (this.subscriptions[name] ?? 0) + 1;
          this.#listeners.add(listener);
          return () => this.#listeners.delete(listener);
        },
        localQueryResult: () => {
          const answer = this.#answers[name];
          if (answer instanceof Error) {
            throw answer;
          }
          return answer;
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
