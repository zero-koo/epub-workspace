import type { ReactNode } from "react";
import type { ErrorCode, ExportFailure } from "../../lib/messages.js";
import { Button } from "../../ui/button.js";

/** 책 정보를 고치면 풀리는 이유(docs/SCREENS.md §16). */
const FIXED_IN_BOOK_INFO = new Set<string>([
  "missing-title",
  "missing-language",
  "invalid-language",
] satisfies (ErrorCode | ExportFailure)[]);

interface RefusalProps {
  code: string | null;
  /** 코드의 문구. */
  children: ReactNode;
  onOpenBookInfo: () => void;
}

/** 내보내지 못한 이유와, 고칠 수 있으면 고칠 곳. */
export function Refusal({ code, children, onOpenBookInfo }: RefusalProps) {
  return (
    <div className="flex flex-col items-start gap-2">
      <p className="text-danger" role="alert">
        {children}
      </p>
      {code !== null && FIXED_IN_BOOK_INFO.has(code) && (
        <Button onClick={onOpenBookInfo}>책 정보 열기</Button>
      )}
    </div>
  );
}
