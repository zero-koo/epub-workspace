import { useEffect, useState } from "react";
import { Banner } from "../../ui/banner.js";
import { Button } from "../../ui/button.js";

export const refresh = (): void => location.reload();

/** 편집기를 새로 배포해 이미 열린 화면이 없는 파일을 불렀다(docs/SCREENS.md §9.7). */
export function NewerEditor() {
  const [isNewer, setIsNewer] = useState(false);
  useEffect(() => {
    const onError = () => setIsNewer(true);
    globalThis.addEventListener("vite:preloadError", onError);
    return () => globalThis.removeEventListener("vite:preloadError", onError);
  }, []);
  return isNewer ? (
    <Banner
      actions={<Button onClick={refresh}>새로고침</Button>}
      title="편집기가 새로워졌습니다."
      tone="warning"
    />
  ) : null;
}
