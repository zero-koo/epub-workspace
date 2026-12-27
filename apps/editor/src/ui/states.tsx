/** 화면마다 같은 네 상태(docs/SCREENS.md §3.1). */

import { type ReactNode, useEffect, useState } from "react";
import { Button, ButtonLink } from "./button.js";

/** 이보다 빨리 오면 아무것도 보이지 않는다. */
const SHOW_AFTER_MS = 200;

export interface LoadingProps {
  /** 읽어 주는 말. 「챕터 목록을 불러오는 중」. */
  label: string;
  /** 올 내용과 같은 자리에 놓은 `Skeleton` 들. */
  children: ReactNode;
}

export function Loading({ label, children }: LoadingProps) {
  const [isLate, setIsLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setIsLate(true), SHOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div aria-busy={true} role="status">
      {isLate ? (
        <>
          <span className="sr-only">{label}</span>
          {children}
        </>
      ) : null}
    </div>
  );
}

/** 회색 판. 크기는 `className` 으로 정한다(`h-4 w-40`). */
export function Skeleton({ className }: { className: string }) {
  return <div className={`rounded-row bg-selected ${className}`} />;
}

export interface EmptyProps {
  /** 무엇이 없는지 한 줄. */
  title: string;
  hint?: string;
  /** 다음에 할 일 버튼. */
  children?: ReactNode;
}

export function Empty({ title, hint, children }: EmptyProps) {
  return (
    <div className="flex flex-col items-center gap-4 p-6 text-center">
      <div className="flex flex-col gap-1">
        <p className="font-medium">{title}</p>
        {hint !== undefined && <p className="text-muted">{hint}</p>}
      </div>
      {children !== undefined && (
        <div className="flex flex-wrap justify-center gap-2">{children}</div>
      )}
    </div>
  );
}

export interface FailureProps {
  /** 무엇이 안 됐고 글이 무사한지. 오류의 글과 코드는 넣지 않는다. */
  message: string;
  onRetry?: () => void;
}

export function Failure({ message, onRetry }: FailureProps) {
  return (
    <div className="flex flex-col items-center gap-4 p-6 text-center">
      <p role="alert">{message}</p>
      {onRetry !== undefined && <Button onClick={onRetry}>다시 시도</Button>}
    </div>
  );
}

/** 지웠거나 남의 것이다. 둘을 구별해 알리지 않는다(ADR-0019). `children` 은 「서재로」 아래에 온다. */
export function NotFound({ children }: { children?: ReactNode }) {
  return (
    <main className="flex flex-col items-start gap-4 p-6">
      <div>
        <h1 className="font-semibold text-title">찾을 수 없습니다.</h1>
        <p className="mt-2 text-muted">지웠거나 볼 수 없는 책입니다.</p>
      </div>
      <ButtonLink to="/">서재로</ButtonLink>
      {children}
    </main>
  );
}
