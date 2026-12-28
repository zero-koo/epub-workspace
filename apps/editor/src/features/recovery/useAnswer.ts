import { useState } from "react";
import { answerFailure } from "./answers.js";

interface Choice {
  /** 무엇에 답하는지. */
  about: string;
  choice: string;
}

export interface Answering {
  /** `run` 이 끝날 때까지 함께 보이는 모든 버튼을 막는다. 두 답이 겹치면 뒤의 것이 앞의 글을 덮는다. */
  answer: (chosen: Choice, run: () => Promise<void>) => Promise<void>;
  /** 버튼의 모습. */
  look: (button: Choice) => { disabled: boolean; isPending: boolean };
  /** 마지막 답이 실패한 까닭. */
  failureOf: (about: string) => string | null;
}

type Step =
  | { kind: "asking"; failed: { about: string; message: string } | null }
  | { kind: "working"; on: Choice };

const ASKING: Step = { kind: "asking", failed: null };

/** 저장 충돌과 복구 제안의 버튼들이 함께 쓴다. */
export function useAnswer(): Answering {
  const [step, setStep] = useState<Step>(ASKING);
  const isOn = ({ about, choice }: Choice) =>
    step.kind === "working" && step.on.about === about && step.on.choice === choice;
  return {
    answer: async (on, run) => {
      setStep({ kind: "working", on });
      try {
        await run();
        setStep(ASKING);
      } catch (error) {
        setStep({ kind: "asking", failed: { about: on.about, message: answerFailure(error) } });
      }
    },
    look: (button) => ({
      disabled: step.kind === "working" && !isOn(button),
      isPending: isOn(button),
    }),
    failureOf: (about) =>
      step.kind === "asking" && step.failed?.about === about ? step.failed.message : null,
  };
}
