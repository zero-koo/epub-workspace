// biome-ignore-all lint/performance/noAwaitInLoops: 가짜 시계를 한 걸음씩 옮긴다
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Autosaver, createAutosaver, SaveRejected } from "./autosaver.js";

type Answer = "saved" | "stale";

/** 답을 손으로 주는 서버. */
function setUp() {
  const sent: { at: number; answer: PromiseWithResolvers<Answer> }[] = [];
  const network = { isOnline: true };
  const start = Date.now();
  const saver: Autosaver = createAutosaver({
    send: () => {
      const answer = Promise.withResolvers<Answer>();
      sent.push({ at: Date.now() - start, answer });
      return answer.promise;
    },
    isOnline: () => network.isOnline,
    onChange: () => undefined,
  });
  const reply = async (index: number, answer: Answer | Error) => {
    const { resolve, reject } = sent[index]!.answer;
    if (answer instanceof Error) {
      reject(answer);
    } else {
      resolve(answer);
    }
    await vi.advanceTimersByTimeAsync(0);
  };
  return { saver, sent, network, reply };
}

const tooLong = new SaveRejected({ kind: "rejected", code: "text-too-long" });

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("자동 저장", () => {
  it("800ms 를 멈추면 한 번 보낸다", async () => {
    const { saver, sent, reply } = setUp();
    for (let count = 0; count < 5; count++) {
      saver.changed();
      await vi.advanceTimersByTimeAsync(300);
    }
    expect(sent).toHaveLength(0);
    expect(saver.status()).toEqual({ kind: "saving" });
    await vi.advanceTimersByTimeAsync(500);
    expect(sent).toHaveLength(1);
    await reply(0, "saved");
    expect(saver.status()).toEqual({ kind: "saved", savedAt: Date.now() });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toHaveLength(1);
  });

  it("쉬지 않고 치면 8초마다 보낸다", async () => {
    const { saver, sent, reply } = setUp();
    for (let elapsed = 0; elapsed < 25_000; elapsed += 100) {
      saver.changed();
      await vi.advanceTimersByTimeAsync(100);
      if (saver.isSending()) {
        await reply(sent.length - 1, "saved");
      }
    }
    expect(sent.map(({ at }) => at)).toEqual([8000, 16_000, 24_000]);
  });

  it("보내는 동안 친 글은 답이 온 뒤 다음 저장에 들어가고, 둘이 겹쳐 가지 않는다", async () => {
    const { saver, sent, reply } = setUp();
    saver.changed();
    await vi.advanceTimersByTimeAsync(800);
    saver.changed();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(sent).toHaveLength(1);
    await reply(0, "saved");
    expect(sent).toHaveLength(2);
    expect(saver.isUnsaved()).toBe(true);
    await reply(1, "saved");
    expect(saver.isUnsaved()).toBe(false);
  });

  it("실패하면 1초부터 두 배씩 늘려 30초마다 다시 한다", async () => {
    const { saver, sent, reply } = setUp();
    saver.changed();
    await vi.advanceTimersByTimeAsync(800);
    for (const [index, wait] of [1000, 2000, 4000, 8000, 16_000, 30_000, 30_000].entries()) {
      await reply(index, new Error("끊김"));
      expect(saver.status()).toEqual({ kind: "retrying" });
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(sent).toHaveLength(index + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(sent).toHaveLength(index + 2);
    }
  });

  it("다시 이어지면 기다리지 않고 바로 다시 한다", async () => {
    const { saver, sent, network, reply } = setUp();
    saver.changed();
    await vi.advanceTimersByTimeAsync(800);
    await reply(0, new Error("끊김"));
    network.isOnline = false;
    saver.wake();
    expect(saver.status()).toEqual({ kind: "offline" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toHaveLength(1);
    network.isOnline = true;
    saver.wake();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toHaveLength(2);
  });

  it("거절되면 고칠 때까지 보내지 않고, 까닭은 서버가 받을 때까지 남는다", async () => {
    const { saver, sent, reply } = setUp();
    saver.changed();
    await vi.advanceTimersByTimeAsync(800);
    await reply(0, tooLong);
    expect(saver.status()).toEqual(tooLong.rejection);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toHaveLength(1);
    expect(await saver.flush()).toBe("rejected");

    saver.changed();
    expect(saver.status()).toEqual({ kind: "saving" });
    expect(saver.rejection()).toEqual(tooLong.rejection);
    await vi.advanceTimersByTimeAsync(800);
    await reply(1, "saved");
    expect(saver.rejection()).toBeNull();
  });

  it("오래된 저장이면 멈추고, 글을 바꾼 뒤에 다시 보낸다", async () => {
    const { saver, sent, reply } = setUp();
    saver.changed();
    await vi.advanceTimersByTimeAsync(800);
    await reply(0, "stale");
    saver.changed();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(saver.status()).toEqual({ kind: "stale" });
    expect(sent).toHaveLength(1);
    saver.reset();
    expect(saver.status()).toEqual({ kind: "saved", savedAt: null });
    saver.changed();
    await vi.advanceTimersByTimeAsync(800);
    expect(sent).toHaveLength(2);
  });

  it("멈춰 두면 보내지 않고, 풀면 이어서 보낸다", async () => {
    const { saver, sent } = setUp();
    saver.changed();
    saver.pause();
    saver.hurry();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toHaveLength(0);
    saver.resume();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toHaveLength(1);
  });

  it("보내는 동안 글을 바꾸면 늦게 온 답을 쓰지 않는다", async () => {
    const { saver, reply } = setUp();
    saver.changed();
    await vi.advanceTimersByTimeAsync(800);
    saver.reset();
    saver.changed();
    await reply(0, "saved");
    expect(saver.isUnsaved()).toBe(true);
  });
});

describe("바로 저장", () => {
  it("보내는 중이면 그 뒤에 친 글까지 저장된 다음 답한다", async () => {
    const { saver, sent, reply } = setUp();
    saver.changed();
    await vi.advanceTimersByTimeAsync(800);
    saver.changed();
    const result = vi.fn();
    void saver.flush().then(result);
    await reply(0, "saved");
    expect(result).not.toHaveBeenCalled();
    expect(sent).toHaveLength(2);
    await reply(1, "saved");
    expect(result).toHaveBeenCalledWith("saved");
  });

  it("보내는 중에 끊기면 답을 기다리지 않고 offline 이다", async () => {
    const { saver, network } = setUp();
    saver.changed();
    const result = saver.flush();
    network.isOnline = false;
    saver.wake();
    expect(await result).toBe("offline");
  });

  it("고친 것이 없으면 보내지 않고 saved 다", async () => {
    const { saver, sent } = setUp();
    expect(await saver.flush()).toBe("saved");
    expect(sent).toHaveLength(0);
  });
});
