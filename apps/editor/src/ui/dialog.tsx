import { AlertDialog as BaseAlertDialog } from "@base-ui/react/alert-dialog";
import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { errorMessage } from "../lib/messages.js";
import { Button, IconButton } from "./button.js";
import { useReturnFocus } from "./returnFocus.js";

const BACKDROP =
  "fixed inset-0 z-40 bg-preview/75 transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0";
const POPUP =
  "fixed z-40 flex flex-col border-line bg-panel text-text shadow-floating outline-none transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0";
const CENTERED =
  "top-1/2 left-1/2 max-h-[calc(100dvh-2rem)] max-w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 rounded-panel border";

/** 글을 넣거나 고르는 칸. Base UI 의 스위치가 숨겨 둔 칸은 뺀다. 버튼부터 쓰는 창은 그 버튼에 `data-first-field` 를 붙인다. */
const FIRST_FIELD =
  ":is(input, textarea):not([type=hidden], [aria-hidden=true], [tabindex='-1'], :disabled), [role=combobox], [role=switch], [data-first-field]";

interface WindowProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** 제목을 읽어 주기만 한다. */
  isTitleHidden?: boolean;
  /** 저장하지 않은 입력이 있다. `Esc`, 바깥 누르기, 닫기가 모두 버릴지 묻는다. */
  isDirty?: boolean;
  /** 아래에 붙박이로 있는 버튼들. */
  footer?: ReactNode;
  children?: ReactNode;
}

export interface DialogProps extends WindowProps {
  /** `small` 은 480px, `large` 는 화면을 거의 채운다. */
  size?: "small" | "large";
}

const DIALOG_SIZES: Record<NonNullable<DialogProps["size"]>, string> = {
  small: "w-120",
  large: "h-[calc(100dvh-4rem)] w-260",
};

/** 큰 창. 닫는 버튼은 `DialogClose` 로 만들어야 저장하지 않은 입력을 묻는다. */
export function Dialog({ size = "small", ...props }: DialogProps) {
  return <Window {...props} shape={`${CENTERED} ${DIALOG_SIZES[size]}`} />;
}

export interface DrawerProps extends WindowProps {
  side?: "left" | "right";
}

const DRAWER_SIDES: Record<NonNullable<DrawerProps["side"]>, string> = {
  left: "left-0 rounded-r-panel border-r",
  right: "right-0 rounded-l-panel border-l",
};

/** 서랍. 폭은 420px 이고 좁은 창에서는 화면에 맞춘다. */
export function Drawer({ side = "right", ...props }: DrawerProps) {
  return <Window {...props} shape={`inset-y-0 w-105 max-w-full ${DRAWER_SIDES[side]}`} />;
}

function Window({
  open,
  onClose,
  title,
  isTitleHidden = false,
  isDirty = false,
  footer,
  children,
  shape,
}: WindowProps & { shape: string }) {
  const [isAsking, setIsAsking] = useState(false);
  const { popupRef, finalFocus } = useReturnFocus(open);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  // 버릴지 묻는 동안 부모가 창을 닫을 수 있다.
  if (!open && isAsking) {
    setIsAsking(false);
  }

  return (
    <BaseDialog.Root
      onOpenChange={(_, details) => {
        if (isDirty) {
          details.cancel();
          setIsAsking(true);
        } else {
          onClose();
        }
      }}
      open={open}
    >
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className={BACKDROP} />
        <BaseDialog.Popup
          className={`${POPUP} ${shape}`}
          data-window=""
          finalFocus={finalFocus}
          initialFocus={() =>
            bodyRef.current?.querySelector<HTMLElement>(FIRST_FIELD) ?? titleRef.current
          }
          ref={popupRef}
        >
          <header className="flex shrink-0 items-center gap-2 py-3 pr-3 pl-6">
            <BaseDialog.Title
              className={`min-w-0 flex-1 font-semibold outline-none ${isTitleHidden ? "sr-only" : "truncate"}`}
              ref={titleRef}
              tabIndex={-1}
            >
              {title}
            </BaseDialog.Title>
            <BaseDialog.Close className="ml-auto" render={<IconButton icon={X} label="닫기" />} />
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6" ref={bodyRef}>
            {children}
          </div>
          {footer !== undefined && (
            <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-line border-t px-6 py-4">
              {footer}
            </footer>
          )}
          <ConfirmDialog
            cancelLabel="계속 고치기"
            confirmLabel="버리기"
            onClose={() => setIsAsking(false)}
            onConfirm={onClose}
            open={isAsking}
            title="저장하지 않은 내용이 있습니다."
          />
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

/** 큰 창과 서랍 안의 「그만두기」 버튼. */
export function DialogClose({ children }: { children: ReactNode }) {
  return <BaseDialog.Close render={<Button>{children}</Button>} />;
}

export interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  /** 「확인」 대신 하는 일을 적는다(「챕터 지우기」). */
  confirmLabel: string;
  cancelLabel?: string;
  /** 끝나면 창을 닫는다. 던지면 창에 오류의 문구를 남긴다. */
  onConfirm: (() => void) | (() => Promise<void>);
}

/** 되돌릴 수 없는 일을 다시 묻는 창. 바깥을 눌러도 닫히지 않는다. */
export function ConfirmDialog({
  open,
  onClose,
  title,
  description,
  confirmLabel,
  cancelLabel = "그만두기",
  onConfirm,
}: ConfirmDialogProps) {
  const [step, setStep] = useState<"asking" | "working" | { failed: string }>("asking");
  const { popupRef, finalFocus } = useReturnFocus(open);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const isWorking = step === "working";

  const close = () => {
    setStep("asking");
    onClose();
  };
  const confirm = async () => {
    try {
      const work = onConfirm();
      // 기다릴 것이 없으면 뒤의 창과 한 번에 닫는다.
      if (work instanceof Promise) {
        setStep("working");
        await work;
      }
      close();
    } catch (error) {
      setStep({ failed: errorMessage(error) });
    }
  };

  return (
    <BaseAlertDialog.Root
      onOpenChange={(_, details) => {
        if (isWorking) {
          details.cancel();
        } else {
          close();
        }
      }}
      open={open}
    >
      <BaseAlertDialog.Portal>
        <BaseAlertDialog.Backdrop className={BACKDROP} />
        <BaseAlertDialog.Popup
          className={`${POPUP} ${CENTERED} w-100 gap-2 overflow-y-auto p-6`}
          data-window=""
          finalFocus={finalFocus}
          initialFocus={titleRef}
          ref={popupRef}
        >
          <BaseAlertDialog.Title
            className="font-semibold outline-none"
            ref={titleRef}
            tabIndex={-1}
          >
            {title}
          </BaseAlertDialog.Title>
          {description !== undefined && (
            <BaseAlertDialog.Description className="text-muted">
              {description}
            </BaseAlertDialog.Description>
          )}
          {typeof step === "object" && (
            <p className="text-danger" role="alert">
              {step.failed}
            </p>
          )}
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <BaseAlertDialog.Close render={<Button disabled={isWorking}>{cancelLabel}</Button>} />
            <Button isPending={isWorking} onClick={() => void confirm()} variant="danger">
              {confirmLabel}
            </Button>
          </div>
        </BaseAlertDialog.Popup>
      </BaseAlertDialog.Portal>
    </BaseAlertDialog.Root>
  );
}
