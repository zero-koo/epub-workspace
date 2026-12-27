import type { Draft, DraftKey } from "./draft.js";
import type { DraftNews, DraftStore } from "./draftStore.js";

const idOf = ({ userId, chapterId, tabId }: DraftKey) => [userId, chapterId, tabId].join("/");

/** 단위 테스트가 IndexedDB 대신 쓴다. 진짜는 `e2e/recovery.spec.ts` 가 본다. */
export class MemoryStore implements DraftStore {
  readonly drafts = new Map<string, Draft>();
  /** 켜면 모든 일이 실패한다. */
  isBroken = false;
  readonly #listeners = new Set<(news: DraftNews) => void>();

  readonly #work = async <Result>(run: () => Result): Promise<Result> => {
    await Promise.resolve();
    if (this.isBroken) {
      throw new DOMException("막힘", "SecurityError");
    }
    return run();
  };

  readonly canOpen = async () => await Promise.resolve(!this.isBroken);
  readonly list = async (userId: string) =>
    await this.#work(() =>
      [...this.drafts.values()]
        .filter((draft) => draft.userId === userId)
        .toSorted((a, b) => b.writtenAt - a.writtenAt),
    );
  readonly put = async (draft: Draft) =>
    await this.#work(() => {
      this.drafts.set(idOf(draft), draft);
    });
  readonly remove = async (key: DraftKey) =>
    await this.#work(() => {
      this.drafts.delete(idOf(key));
    });
  readonly forget = async (userId: string) =>
    await this.#work(() => {
      for (const [id, draft] of this.drafts) {
        if (draft.userId === userId) {
          this.drafts.delete(id);
        }
      }
    });
  readonly tell = (news: DraftNews) => {
    for (const listener of this.#listeners) {
      listener(news);
    }
  };
  readonly listen = (listener: (news: DraftNews) => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
}
