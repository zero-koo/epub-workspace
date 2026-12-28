import { CircleUserRound } from "lucide-react";
import { useState } from "react";
import { useAuth } from "../../auth/provider.js";
import { chooseTheme, currentTheme, type Theme } from "../../theme.js";
import { IconButton } from "../../ui/button.js";
import { ConfirmDialog } from "../../ui/dialog.js";
import { Menu, MenuChoices, MenuItem, MenuLink, MenuSeparator } from "../../ui/menu.js";
import { ShortcutsDialog } from "../../ui/shortcutsDialog.js";
import { forgetLocalDrafts, hasLocalDrafts } from "../recovery/index.js";

const THEMES: readonly { value: Theme; label: string }[] = [
  { value: "system", label: "기기 설정 따르기" },
  { value: "light", label: "밝게" },
  { value: "dark", label: "어둡게" },
];

/** 계정 메뉴. 화면색, 단축키, 휴지통, 로그아웃(docs/SCREENS.md §5). */
export function AccountMenu() {
  const { signOut } = useAuth();
  const [theme, setTheme] = useState(currentTheme);
  const [opened, setOpened] = useState<"shortcuts" | "unsaved" | "failed" | null>(null);
  const close = () => setOpened(null);

  /** 함께 쓰는 컴퓨터에 원고가 남지 않게, 다 지운 뒤에만 로그아웃한다. */
  const forgetAndSignOut = async () => {
    await forgetLocalDrafts();
    await signOut();
  };
  const leave = async () => {
    // 남은 글이 있는지 알 수 없으면 있는 것으로 보고 묻는다.
    if (await hasLocalDrafts().catch(() => true)) {
      setOpened("unsaved");
      return;
    }
    try {
      await forgetAndSignOut();
    } catch {
      setOpened("failed");
    }
  };

  return (
    <>
      <Menu align="end" trigger={<IconButton icon={CircleUserRound} label="계정" />}>
        <MenuChoices
          choices={THEMES}
          label="화면"
          onChange={(value) => {
            chooseTheme(value);
            setTheme(value);
          }}
          value={theme}
        />
        <MenuSeparator />
        <MenuItem onSelect={() => setOpened("shortcuts")}>단축키</MenuItem>
        <MenuLink to="/trash">휴지통</MenuLink>
        <MenuSeparator />
        <MenuItem onSelect={() => void leave()}>로그아웃</MenuItem>
      </Menu>
      <ShortcutsDialog onClose={close} open={opened === "shortcuts"} />
      <ConfirmDialog
        cancelLabel="머무르기"
        confirmLabel="지우고 로그아웃"
        description="로그아웃하면 지워집니다."
        onClose={close}
        onConfirm={forgetAndSignOut}
        open={opened === "unsaved"}
        title="저장하지 못한 글이 이 기기에 있습니다."
      />
      <ConfirmDialog
        cancelLabel="머무르기"
        confirmLabel="다시 시도"
        onClose={close}
        onConfirm={forgetAndSignOut}
        open={opened === "failed"}
        title="로그아웃하지 못했습니다."
      />
    </>
  );
}
