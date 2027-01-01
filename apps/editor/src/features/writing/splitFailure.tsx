import { Banner } from "../../ui/banner.js";
import { Button } from "../../ui/button.js";

interface SplitFailureProps {
  message: string;
  onClose: () => void;
}

/** 챕터를 나누지 못한 까닭(docs/SCREENS.md §9.2). 커서가 어디에 있든 보이게 원고 위에 붙어 있다. */
export function SplitFailure({ message, onClose }: SplitFailureProps) {
  return (
    <div className="sticky top-2 z-20">
      <Banner
        actions={<Button onClick={onClose}>닫기</Button>}
        title="챕터를 나누지 않았습니다."
        tone="danger"
      >
        {message}
      </Banner>
    </div>
  );
}
