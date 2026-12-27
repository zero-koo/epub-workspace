/** 단계마다 걸린 밀리초를 모은다. */
export function stepTimer<Step extends string>() {
  const steps = new Map<Step, number>();
  const timed = async <Value>(step: Step, work: Promise<Value>): Promise<Value> => {
    const startedAt = performance.now();
    const value = await work;
    steps.set(step, Math.round(performance.now() - startedAt));
    return value;
  };
  return { steps, timed };
}
