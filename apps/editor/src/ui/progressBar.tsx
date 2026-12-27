import { Progress } from "@base-ui/react/progress";

export interface ProgressBarProps {
  /** 읽는 이름. 「올리는 중」. */
  label: string;
  /** 0 부터 1 까지. 남은 양을 모르면 `null` 이고 움직임만 보인다. */
  ratio: number | null;
}

export function ProgressBar({ label, ratio }: ProgressBarProps) {
  return (
    <Progress.Root aria-label={label} max={1} value={ratio}>
      <Progress.Track className="h-1 overflow-hidden rounded-full bg-selected">
        <Progress.Indicator className="h-full bg-primary data-indeterminate:w-full data-indeterminate:animate-pulse" />
      </Progress.Track>
    </Progress.Root>
  );
}
