/**
 * 언제 저장할지 정하는 상태 기계(docs/SCREENS.md §9.4). 무엇을 어디로 보내는지는 모른다. 챕터의 본문과 제목이 하나씩
 * 갖는다.
 */

import type { PublicErrorCode } from "@epub/backend/convex/lib/publicErrors.js";
import type { FlushResult, SaveStatus } from "../../contracts.js";

/** 이만큼 멈추면 보낸다. */
const IDLE_MS = 800;
/** 쉬지 않고 쳐도 이만큼 지나면 보낸다. */
const LONGEST_WAIT_MS = 8000;
const FIRST_RETRY_MS = 1000;
const LAST_RETRY_MS = 30_000;

/** 서버가 글을 거절했다. `ids` 는 빼면 저장되는 이미지의 `src` 다. */
export type Rejection =
  | { kind: "rejected"; code: Exclude<PublicErrorCode, "image-not-found"> }
  | { kind: "rejected"; code: "image-not-found"; ids: readonly string[] };

/** 서버가 받지 않는 글이다. 같은 글을 다시 보내도 답이 같다. */
export class SaveRejected extends Error {
  override readonly name = "SaveRejected";
  readonly rejection: Rejection;

  constructor(rejection: Rejection, options?: ErrorOptions) {
    super(rejection.code, options);
    this.rejection = rejection;
  }
}

type Phase =
  /** 고친 것이 있으면 때가 되어 보낸다. */
  | { kind: "ready" }
  /** `revision` 까지의 글을 보냈다. */
  | { kind: "sending"; revision: number; failures: number }
  | { kind: "failed"; failures: number; retryAt: number }
  | { kind: "stale" }
  | Rejection;

type Answer = "saved" | "stale" | "failed" | Rejection;

export interface AutosaverOptions {
  /** 지금 글을 보낸다. 거절되면 `SaveRejected` 를 던진다. 다른 예외는 다시 해 볼 실패다. */
  send: () => Promise<"saved" | "stale">;
  isOnline: () => boolean;
  onChange: () => void;
}

export interface Autosaver {
  status: () => SaveStatus;
  /** 마지막으로 거절된 까닭. 고치는 동안에도 남고, 서버가 받으면 `null` 이다. 배너가 깜빡이지 않게 한다. */
  rejection: () => Rejection | null;
  /** 서버가 아직 받지 않은 글이 있다. */
  isUnsaved: () => boolean;
  isSending: () => boolean;
  /** 글이 바뀌었다. */
  changed: () => void;
  /** 바로 보내고, 지금까지의 글이 어떻게 됐는지 준다. */
  flush: () => Promise<FlushResult>;
  /** 때를 기다리지 않고 보낸다. 멈춰 두었으면 보내지 않는다. */
  hurry: () => void;
  /**
   * 네트워크나 로그인이 바뀌었거나 챕터를 다시 열었다. 실패한 저장을 바로 다시 한다. 저장할 곳이 없던 글도 다시 보낸다. 책을
   * 휴지통에서 되살렸을 수 있다.
   */
  wake: () => void;
  /** 다른 곳에서 먼저 저장했다. `reset` 할 때까지 보내지 않는다. */
  markStale: () => void;
  reject: (rejection: Rejection) => void;
  /** 지금 글이 서버의 글이다. */
  reset: () => void;
  pause: () => void;
  resume: () => void;
  dispose: () => void;
}

export function createAutosaver({ send, isOnline, onChange }: AutosaverOptions): Autosaver {
  let phase: Phase = { kind: "ready" };
  let revision = 0;
  let savedRevision = 0;
  let savedAt: number | null = null;
  let editedAt = 0;
  /** 아직 보내지 않은 첫 고침의 때. */
  let unsentSince: number | null = null;
  let rejection: Rejection | null = null;
  let isPaused = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let waiting: { revision: number; resolve: (result: FlushResult) => void }[] = [];

  const isUnsaved = () => savedRevision < revision;

  const canSend = () =>
    isUnsaved() && isOnline() && (phase.kind === "ready" || phase.kind === "failed");

  const dueAt = () =>
    phase.kind === "failed"
      ? phase.retryAt
      : Math.min(editedAt + IDLE_MS, (unsentSince ?? editedAt) + LONGEST_WAIT_MS);

  const schedule = () => {
    clearTimeout(timer);
    if (!isPaused && canSend()) {
      timer = setTimeout(() => void sendNow(), Math.max(0, dueAt() - Date.now()));
    }
  };

  /** `flush` 가 기다리는 답. 아직 모르면 `null` 이다. */
  const resultOf = (target: number): FlushResult | null => {
    if (savedRevision >= target) {
      return "saved";
    }
    if (phase.kind === "stale" || phase.kind === "rejected") {
      return phase.kind;
    }
    return !isOnline() || phase.kind === "failed" ? "offline" : null;
  };

  const settle = () => {
    waiting = waiting.filter(({ revision: target, resolve }) => {
      const result = resultOf(target);
      if (result === null) {
        return true;
      }
      resolve(result);
      return false;
    });
  };

  const moveTo = (next: Phase) => {
    phase = next;
    settle();
    if (waiting.length > 0 && canSend()) {
      void sendNow();
    } else {
      schedule();
      onChange();
    }
  };

  const sendNow = async (): Promise<void> => {
    clearTimeout(timer);
    if (!canSend()) {
      return;
    }
    const sending: Phase = {
      kind: "sending",
      revision,
      failures: phase.kind === "failed" ? phase.failures : 0,
    };
    phase = sending;
    unsentSince = null;
    onChange();
    const answer = await answerTo(send);
    // 보내는 동안 글을 통째로 바꿨으면 이 답은 옛 글의 것이다.
    if (phase === sending) {
      moveTo(after(sending, answer));
    }
  };

  const after = (sending: { revision: number; failures: number }, answer: Answer): Phase => {
    if (answer === "saved") {
      savedRevision = sending.revision;
      savedAt = Date.now();
      rejection = null;
      return { kind: "ready" };
    }
    if (answer === "stale") {
      return { kind: "stale" };
    }
    if (answer === "failed") {
      const failures = sending.failures + 1;
      const wait = Math.min(FIRST_RETRY_MS * 2 ** (failures - 1), LAST_RETRY_MS);
      return { kind: "failed", failures, retryAt: Date.now() + wait };
    }
    rejection = answer;
    // 보내는 동안 이미 고쳤으면 고친 글을 다시 보낸다.
    return sending.revision < revision ? { kind: "ready" } : answer;
  };

  return {
    status: () => {
      if (phase.kind === "stale" || phase.kind === "rejected") {
        return phase;
      }
      if (!isOnline()) {
        return { kind: "offline" };
      }
      if (!isUnsaved()) {
        return { kind: "saved", savedAt };
      }
      const isRetrying =
        phase.kind === "failed" || (phase.kind === "sending" && phase.failures > 0);
      return { kind: isRetrying ? "retrying" : "saving" };
    },
    rejection: () => rejection,
    isUnsaved,
    isSending: () => phase.kind === "sending",
    changed: () => {
      revision += 1;
      editedAt = Date.now();
      unsentSince ??= editedAt;
      if (phase.kind === "rejected") {
        phase = { kind: "ready" };
      }
      schedule();
      onChange();
    },
    flush: () =>
      new Promise((resolve) => {
        waiting.push({ revision, resolve });
        void sendNow();
        settle();
      }),
    hurry: () => {
      if (!isPaused) {
        void sendNow();
      }
    },
    wake: () => {
      if (phase.kind === "failed" && isOnline()) {
        phase = { ...phase, retryAt: Date.now() };
      } else if (phase.kind === "rejected" && phase.code === "not-found") {
        phase = { kind: "ready" };
      }
      settle();
      schedule();
      onChange();
    },
    markStale: () => moveTo({ kind: "stale" }),
    reject: (reason) => {
      rejection = reason;
      moveTo(reason);
    },
    reset: () => {
      savedRevision = revision;
      savedAt = null;
      unsentSince = null;
      rejection = null;
      moveTo({ kind: "ready" });
    },
    pause: () => {
      isPaused = true;
      schedule();
    },
    resume: () => {
      isPaused = false;
      schedule();
    },
    dispose: () => {
      isPaused = true;
      clearTimeout(timer);
    },
  };
}

async function answerTo(send: AutosaverOptions["send"]): Promise<Answer> {
  try {
    return await send();
  } catch (error) {
    return error instanceof SaveRejected ? error.rejection : "failed";
  }
}
