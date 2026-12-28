import { expect, it } from "vitest";
import { besideParagraph, besideSelection } from "./position.js";

const visible = { left: 0, right: 320, top: 52, bottom: 500 };
const menu = { width: 300, height: 40 };
const line = (top: number, left = 100, right = 140) => ({ left, right, top, bottom: top + 20 });

it("고른 글 바로 위의 가운데에 둔다", () => {
  expect(besideSelection(line(200, 160, 200), { width: 100, height: 40 }, visible)).toEqual({
    left: 130,
    top: 152,
  });
});

it("위에 자리가 없으면 아래에 둔다", () => {
  expect(besideSelection(line(60), menu, visible)?.top).toBe(88);
});

it("어느 자리에서도 창 밖으로 나가지 않는다", () => {
  for (const text of [line(52, 0, 10), line(470, 310, 320), { ...line(40), bottom: 900 }]) {
    const place = besideSelection(text, menu, visible);
    expect(place?.left).toBeGreaterThanOrEqual(0);
    expect((place?.left ?? 0) + menu.width).toBeLessThanOrEqual(visible.right);
    expect(place?.top).toBeGreaterThanOrEqual(visible.top);
    expect((place?.top ?? 0) + menu.height).toBeLessThanOrEqual(visible.bottom);
  }
});

it("고른 글이 밀려 올라가 안 보이면 숨는다", () => {
  expect(besideSelection(line(20), menu, visible)).toBeNull();
  expect(besideSelection(line(510), menu, visible)).toBeNull();
});

it("쓰던 메뉴는 고른 글이 밀려 나가도 보이는 자리의 끝에 남는다", () => {
  expect(besideSelection(line(-300), menu, visible, { isKept: true })?.top).toBe(60);
  expect(besideSelection(line(900), menu, visible, { isKept: true })?.top).toBe(452);
});

it("「+」는 문단의 왼쪽에, 여백이 좁으면 오른쪽 끝에 둔다", () => {
  const button = { width: 32, height: 32 };
  expect(besideParagraph(line(100, 60, 300), button, visible)).toEqual({ left: 24, top: 94 });
  expect(besideParagraph(line(100, 24, 296), button, visible)).toEqual({ left: 264, top: 94 });
  expect(besideParagraph(line(600), button, visible)).toBeNull();
});
