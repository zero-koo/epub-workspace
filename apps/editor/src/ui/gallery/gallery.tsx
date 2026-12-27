/** 부품 모음. 개발할 때 `/dev/parts` 에서만 열리고, 스크린샷과 접근성 테스트가 이것을 본다. */

import { ImagePlus, Settings, Trash2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Banner } from "../banner.js";
import { Button, type ButtonVariant, IconButton } from "../button.js";
import { ConfirmDialog, Dialog, DialogClose, Drawer } from "../dialog.js";
import { SelectField, SwitchField, TextArea, TextField } from "../field.js";
import { ContextMenu, Menu, MenuChoices, MenuItem, MenuLink, MenuSeparator } from "../menu.js";
import { notify } from "../notices.js";
import { ProgressBar } from "../progressBar.js";
import { Empty, Failure, Skeleton } from "../states.js";

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "내보내기",
  secondary: "그만두기",
  danger: "영구 삭제",
  quiet: "책 정보",
};

const THEMES = [
  { value: "system", label: "기기 설정 따르기" },
  { value: "light", label: "밝게" },
  { value: "dark", label: "어둡게" },
] as const;

const LANGUAGES = [
  { value: "ko", label: "한국어" },
  { value: "en", label: "영어" },
  { value: "ja", label: "일본어" },
] as const;

const nothing = () => undefined;

const failLater = async () => {
  await new Promise((resolve) => setTimeout(resolve, 1000));
  throw new Error("보이면 안 되는 글");
};

export function Gallery() {
  return (
    <main className="mx-auto flex max-w-180 flex-col gap-8 p-6">
      <h1 className="font-semibold text-title">부품 모음</h1>
      <Buttons />
      <Fields />
      <Section title="배너">
        <Banner title="오프라인입니다." tone="info">
          이어지면 저절로 저장합니다.
        </Banner>
        <Banner
          actions={
            <>
              <Button>내 글로 저장</Button>
              <Button>내 글은 새 챕터로 두고 불러오기</Button>
            </>
          }
          title="이 챕터가 다른 탭이나 기기에서 먼저 저장되었습니다."
          tone="warning"
        >
          지금 화면의 글은 아직 저장되지 않았습니다.
        </Banner>
        <Banner title="저장할 수 없습니다." tone="danger">
          챕터가 너무 깁니다. 챕터를 나눠 주세요.
        </Banner>
      </Section>
      <Section title="상태">
        <Empty hint="새로 쓰거나 가지고 있는 EPUB 을 가져오세요." title="아직 책이 없습니다.">
          <Button variant="primary">새 책</Button>
          <Button>가져오기</Button>
        </Empty>
        <Failure message="서재를 불러오지 못했습니다." onRetry={nothing} />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-4 w-60" />
        </div>
        <ProgressBar label="올리는 중" ratio={0.42} />
        <ProgressBar label="읽는 중" ratio={null} />
      </Section>
      <Windows />
      <Menus />
      <Section title="알림">
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => notify("새 챕터로 꺼냈습니다.")}>알리기</Button>
          <Button
            onClick={() =>
              notify("『봄밤』을 휴지통으로 옮겼습니다.", {
                label: "되돌리기",
                run: () => notify("되돌렸습니다."),
              })
            }
          >
            되돌리기와 함께 알리기
          </Button>
        </div>
      </Section>
    </main>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4">
      <h2 className="font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Buttons() {
  return (
    <Section title="버튼">
      {(Object.keys(VARIANTS) as ButtonVariant[]).map((variant) => (
        <div className="flex flex-wrap items-center gap-2" key={variant}>
          <Button variant={variant}>{VARIANTS[variant]}</Button>
          <Button disabled={true} variant={variant}>
            꺼짐
          </Button>
          <Button isPending={true} variant={variant}>
            하는 중
          </Button>
          <IconButton icon={ImagePlus} label={`${VARIANTS[variant]} 아이콘`} variant={variant} />
        </div>
      ))}
      <div>
        <Button aria-pressed={true} variant="quiet">
          켜진 버튼
        </Button>
      </div>
    </Section>
  );
}

function Fields() {
  const [title, setTitle] = useState("봄밤");
  const [memo, setMemo] = useState("가".repeat(470));
  const [language, setLanguage] = useState<(typeof LANGUAGES)[number]["value"]>("ko");
  const [hasDrafts, setHasDrafts] = useState(false);
  const [isChecked, setIsChecked] = useState(true);
  return (
    <Section title="칸">
      <TextField hint="표지 아래에 보입니다." label="제목" onChange={setTitle} value={title} />
      <TextField
        error="언어 태그가 아닙니다. 예: ko, en-US"
        label="언어 태그"
        onChange={nothing}
        value="한국말"
      />
      <TextArea label="메모" limit={500} onChange={setMemo} value={memo} />
      <SelectField label="언어" onChange={setLanguage} options={LANGUAGES} value={language} />
      <SwitchField
        hint="초안 3개는 책에 들어가지 않습니다."
        isOn={hasDrafts}
        label="초안 챕터 포함"
        onChange={setHasDrafts}
      />
      <SwitchField label="표준 검사" isOn={isChecked} onChange={setIsChecked} />
    </Section>
  );
}

type OpenWindow = "dialog" | "form" | "drawer" | "confirm" | "failing" | "vanishing";

function Windows() {
  const [open, setOpen] = useState<OpenWindow | null>(null);
  const [isVanished, setIsVanished] = useState(false);
  const [name, setName] = useState("");
  const close = () => {
    setOpen(null);
    setName("");
  };
  return (
    <Section title="창과 서랍">
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setOpen("dialog")}>큰 창</Button>
        <Button onClick={() => setOpen("form")}>고치는 창</Button>
        <Button onClick={() => setOpen("drawer")}>서랍</Button>
        <Button onClick={() => setOpen("confirm")}>다시 묻는 창</Button>
        <Button onClick={() => setOpen("failing")}>실패하는 창</Button>
        {isVanished ? null : <Button onClick={() => setOpen("vanishing")}>사라지는 버튼</Button>}
      </div>
      <Dialog
        footer={<DialogClose>그만두기</DialogClose>}
        onClose={close}
        open={open === "dialog"}
        title="입력 칸이 없는 창"
      >
        <p>제목으로 초점이 갑니다.</p>
      </Dialog>
      <Dialog
        footer={
          <>
            <DialogClose>그만두기</DialogClose>
            <Button onClick={close} variant="primary">
              만들기
            </Button>
          </>
        }
        isDirty={name !== ""}
        onClose={close}
        open={open === "form"}
        title="새 책"
      >
        <TextField label="책 제목" onChange={setName} value={name} />
      </Dialog>
      <Drawer
        footer={<DialogClose>그만두기</DialogClose>}
        isDirty={name !== ""}
        onClose={close}
        open={open === "drawer"}
        title="책 정보"
      >
        <TextField label="저자" onChange={setName} value={name} />
      </Drawer>
      <ConfirmDialog
        confirmLabel="챕터 지우기"
        description="본문과 버전 기록이 함께 지워지고 되살릴 수 없습니다."
        onClose={close}
        onConfirm={nothing}
        open={open === "confirm"}
        title="『12화』를 지울까요?"
      />
      <ConfirmDialog
        confirmLabel="지우기"
        onClose={close}
        onConfirm={() => setIsVanished(true)}
        open={open === "vanishing"}
        title="이 창을 연 버튼을 지울까요?"
      />
      <ConfirmDialog
        confirmLabel="지우기"
        onClose={close}
        onConfirm={failLater}
        open={open === "failing"}
        title="끝내 실패하는 일을 할까요?"
      />
    </Section>
  );
}

function Menus() {
  const [theme, setTheme] = useState<(typeof THEMES)[number]["value"]>("system");
  const [isAsking, setIsAsking] = useState(false);
  const [isRemoved, setIsRemoved] = useState(false);
  const items = (
    <>
      <MenuItem onSelect={nothing} shortcut="F2">
        이름 바꾸기
      </MenuItem>
      <MenuItem isDisabled={true} onSelect={nothing}>
        위로 옮기기
      </MenuItem>
      <MenuSeparator />
      <MenuItem isDanger={true} onSelect={() => setIsAsking(true)}>
        지우기
      </MenuItem>
    </>
  );
  return (
    <Section title="메뉴">
      <div className="flex flex-wrap items-center gap-2">
        <Menu trigger={<Button>챕터 메뉴</Button>}>{items}</Menu>
        <Menu trigger={<IconButton icon={Settings} label="계정" />}>
          <MenuChoices choices={THEMES} label="화면" onChange={setTheme} value={theme} />
          <MenuSeparator />
          <MenuLink to="/trash">휴지통</MenuLink>
        </Menu>
        {isRemoved ? null : (
          <Menu trigger={<IconButton icon={Trash2} label="스스로 사라지는 메뉴" />}>
            <MenuItem onSelect={() => setIsRemoved(true)}>메뉴 버튼 없애기</MenuItem>
          </Menu>
        )}
      </div>
      <ContextMenu items={items}>
        <button className="rounded-row border border-line p-4 text-left" type="button">
          오른쪽 버튼으로 누르는 줄
        </button>
      </ContextMenu>
      <ConfirmDialog
        confirmLabel="챕터 지우기"
        onClose={() => setIsAsking(false)}
        onConfirm={nothing}
        open={isAsking}
        title="메뉴에서 연 창"
      />
    </Section>
  );
}
