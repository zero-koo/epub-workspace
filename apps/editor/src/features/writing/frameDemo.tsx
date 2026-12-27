import { useState } from "react";
import { Drawer } from "../../ui/dialog.js";
import { TextField } from "../../ui/field.js";
import { ShortcutsDialog } from "../../ui/shortcutsDialog.js";
import { WritingFrame } from "./frame.js";
import type { SidePanel, WritingWindow } from "./windows.js";

const CHAPTERS = ["1화", "2화", "3화"];
const nothing = () => undefined;

/** 서버와 로그인 없이 틀만 보는 화면. `/dev/parts?view=writing` 에서 배치 테스트가 이것을 본다. */
export function FrameDemo() {
  const [window, setWindow] = useState<WritingWindow | null>(null);
  const [side, setSide] = useState<SidePanel | null>(null);
  const [query, setQuery] = useState("");
  const [savedAt] = useState(() => Date.now());
  return (
    <>
      <WritingFrame
        book={{ title: "아주 긴 제목을 가진 웹소설, 봄밤에 만난 사람들의 이야기", language: "ko" }}
        chapters={
          <ul className="p-2">
            {CHAPTERS.map((title) => (
              <li key={title}>
                <button className="w-full rounded-row px-2 py-1 text-left" type="button">
                  {title}
                </button>
              </li>
            ))}
          </ul>
        }
        characters={4812}
        hasLocalBackup={true}
        manuscript={<p className="mx-auto max-w-140 p-6 text-manuscript">원고가 오는 자리</p>}
        onOpenHistory={nothing}
        onSave={nothing}
        onSide={setSide}
        onWindow={setWindow}
        preview={
          <button className="m-6" type="button">
            미리보기가 오는 자리
          </button>
        }
        side={side}
        sidePanels={
          side === "find" && (
            <div className="p-4">
              <TextField label="찾는 말" onChange={setQuery} value={query} />
            </div>
          )
        }
        status={{ kind: "saved", savedAt }}
        window={window}
      />
      <Drawer onClose={() => setWindow(null)} open={window?.kind === "images"} title="이미지">
        올린 이미지가 없습니다.
      </Drawer>
      <ShortcutsDialog onClose={() => setWindow(null)} open={window?.kind === "shortcuts"} />
    </>
  );
}
