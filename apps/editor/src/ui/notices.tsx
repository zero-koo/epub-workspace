import { Toast } from "@base-ui/react/toast";
import { X } from "lucide-react";
import { Button, IconButton } from "./button.js";

const SHOWN_MS = 5000;
/** 되돌리기처럼 누를 것이 있을 때. */
const SHOWN_WITH_ACTION_MS = 10_000;

const manager = Toast.createToastManager();

export interface NoticeAction {
  /** 「되돌리기」, 「열기」. */
  label: string;
  run: () => void;
}

/**
 * 끝난 일을 왼쪽 아래에 알린다(docs/SCREENS.md §3.2). 5초, 버튼이 있으면 10초 보이고 마우스나 초점이 있으면 남는다.
 *
 * 실패는 이것으로 알리지 않는다. 일어난 자리에 남긴다. 돌려준 것을 부르면 알림을 거둔다.
 */
export function notify(message: string, action?: NoticeAction): () => void {
  const id = manager.add({
    title: message,
    timeout: action === undefined ? SHOWN_MS : SHOWN_WITH_ACTION_MS,
    ...(action !== undefined && {
      actionProps: {
        children: action.label,
        onClick: () => {
          manager.close(id);
          action.run();
        },
      },
    }),
  });
  return () => manager.close(id);
}

/** 알림이 뜨는 자리. `__root.tsx` 가 한 번 그린다. */
export function Notices() {
  return (
    <Toast.Provider toastManager={manager}>
      <Toast.Portal>
        <Toast.Viewport
          aria-label="알림"
          className="fixed bottom-12 left-4 z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col-reverse gap-2"
          role="status"
        >
          <NoticeList />
        </Toast.Viewport>
      </Toast.Portal>
    </Toast.Provider>
  );
}

function NoticeList() {
  const { toasts } = Toast.useToastManager();
  return toasts.map((toast) => (
    <Toast.Root
      className="rounded-panel border border-line bg-panel text-text shadow-floating transition-opacity duration-150 data-limited:hidden data-ending-style:opacity-0 data-starting-style:opacity-0"
      key={toast.id}
      swipeDirection={[]}
      toast={toast}
    >
      <Toast.Content className="flex items-center gap-2 py-2 pr-2 pl-4">
        <Toast.Title className="min-w-0 flex-1 wrap-anywhere" render={<p />} />
        {toast.actionProps !== undefined && <Toast.Action render={<Button variant="quiet" />} />}
        <Toast.Close render={<IconButton icon={X} label="알림 닫기" />} />
      </Toast.Content>
    </Toast.Root>
  ));
}
