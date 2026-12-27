import { CircleAlert, Info, type LucideIcon, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";

export type BannerTone = "info" | "warning" | "danger";

const TONES: Record<BannerTone, { icon: LucideIcon; colors: string }> = {
  info: { icon: Info, colors: "border-line bg-panel text-text" },
  warning: { icon: TriangleAlert, colors: "border-warning bg-warning-bg text-warning" },
  danger: { icon: CircleAlert, colors: "border-danger bg-danger-bg text-danger" },
};

export interface BannerProps {
  tone: BannerTone;
  title: string;
  children?: ReactNode;
  /** 버튼들. */
  actions?: ReactNode;
}

/** 일어난 자리에 남는 알림. 스스로 사라지지 않는다. */
export function Banner({ tone, title, children, actions }: BannerProps) {
  const { icon: Icon, colors } = TONES[tone];
  return (
    <div className={`flex gap-3 rounded-control border p-4 ${colors}`}>
      <Icon aria-hidden={true} className="mt-px shrink-0" size={18} />
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex flex-col gap-1" role={tone === "danger" ? "alert" : "status"}>
          <p className="font-semibold">{title}</p>
          {children !== undefined && <div className="text-text">{children}</div>}
        </div>
        {actions !== undefined && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
    </div>
  );
}
