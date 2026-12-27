/** 단위 테스트에서 서버 대신 답하는 Convex 클라이언트와, 그 위에 화면 하나를 그리는 법. */

import type { Doc } from "@epub/backend/convex/_generated/dataModel.js";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { ConvexProvider, type ConvexReactClient } from "convex/react";
import { type FunctionReference, getFunctionName } from "convex/server";
import { act, type ComponentType } from "react";
import { createRoot, type Root } from "react-dom/client";
import { vi } from "vitest";

type Answer = { data: unknown } | { error: Error } | null;

export class FakeConvex {
  /** 구독한 질의의 답. `null` 이면 아직 오지 않았다. */
  answer: Answer = null;
  readonly calls: { name: string; args: unknown }[] = [];
  readonly #listeners = new Set<() => void>();

  /** 답을 바꾸고 화면에 알린다. */
  readonly reply = async (answer: Answer) =>
    await settle(() => {
      this.answer = answer;
      for (const listener of this.#listeners) {
        listener();
      }
    });

  readonly client = {
    watchQuery: () => ({
      onUpdate: (listener: () => void) => {
        this.#listeners.add(listener);
        return () => this.#listeners.delete(listener);
      },
      localQueryResult: () => {
        if (this.answer !== null && "error" in this.answer) {
          throw this.answer.error;
        }
        return this.answer?.data;
      },
      journal: () => undefined,
    }),
    mutation: async (ref: FunctionReference<"mutation">, args: unknown) => {
      this.calls.push({ name: getFunctionName(ref), args });
      return await Promise.resolve(null);
    },
    action: async () => await Promise.resolve([]),
  } as unknown as ConvexReactClient;
}

let root: Root | undefined;

/** 한 가지를 하고 화면이 다 바뀔 때까지 기다린다. `act` 가 주는 것은 Promise 가 아니라 thenable 이다. */
export const settle = async (step: () => void) => await Promise.resolve(act(async () => step()));

export async function show(Screen: ComponentType, { client } = new FakeConvex()): Promise<void> {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("scrollTo", vi.fn());
  // jsdom 에 없다.
  Element.prototype.checkVisibility = function isShown() {
    return this.isConnected;
  };
  document.body.innerHTML = "<div></div>";
  const rootRoute = createRootRoute({
    component: () => (
      <ConvexProvider client={client}>
        <Screen />
      </ConvexProvider>
    ),
  });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  root = createRoot(document.querySelector("div") as Element);
  await settle(() => root?.render(<RouterProvider router={router as never} />));
}

export const close = async () => await settle(() => root?.unmount());

export const button = (label: string): HTMLElement => {
  const found = [...document.querySelectorAll<HTMLElement>("button, [role^=menuitem]")].find(
    ({ textContent, ariaLabel }) => (ariaLabel ?? textContent) === label,
  );
  if (found === undefined) {
    throw new Error(`「${label}」 버튼이 없다`);
  }
  return found;
};

export const press = async (label: string) => await settle(() => button(label).click());

export const books = (count: number): Doc<"projects">[] =>
  Array.from({ length: count }, (_, index) => ({
    _id: `p${index}` as Doc<"projects">["_id"],
    _creationTime: 0,
    ownerId: "u" as Doc<"projects">["ownerId"],
    title: `책 ${index}`,
    language: "ko",
    metadata: { subjects: [], contributors: [] },
    lifecycle: { state: "active" },
  }));
