import { Progress } from "@base-ui/react/progress";

export interface ProgressBarProps {
  /** 읽는 이름. 「올리는 중」. */
  label: string;
  /** 0 부터 1 까지. 남은 양을 모르면 `null` 이고 빈 막대다. 끝없이 도는 움직임은 쓰지 않는다(docs/SCREENS.md §2.5). */
  ratio: number | null;
}

export function ProgressBar({ label, ratio }: ProgressBarProps) {
  return (
    <Progress.Root aria-label={label} max={1} value={ratio}>
      <Progress.Track className="h-1 overflow-hidden rounded-full bg-selected">
        <Progress.Indicator className="h-full bg-primary data-indeterminate:w-0" />
      </Progress.Track>
    </Progress.Root>
  );
}
