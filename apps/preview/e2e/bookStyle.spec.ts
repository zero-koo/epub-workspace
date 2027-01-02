import {
  BASIC_STYLE,
  type BookStyle,
  bookStyleCss,
  PAPER_BOOK_STYLE,
  WEB_NOVEL_STYLE,
} from "@epub/epub/book-style";
import { expect, type FrameLocator } from "@playwright/test";
import { READER_STYLE } from "../src/readerStyle.js";
import { it as test } from "./sites.js";

/** 브라우저의 글자 크기(16px)를 곱하지 않고 읽게 1em 의 배수로 준다. */
const inEm = async (frame: FrameLocator, text: string, property: string): Promise<number> =>
  await frame.getByText(text, { exact: true }).evaluate((element, name) => {
    const { fontSize, [name as "marginTop"]: value } = getComputedStyle(element);
    return Math.round((Number.parseFloat(value) / Number.parseFloat(fontSize)) * 100) / 100;
  }, property);

const styleSheet = (frame: FrameLocator) => async () => await frame.locator("style").textContent();

test("고른 스타일로 그리고, 바꾸면 같은 글을 바로 새 모양으로 보인다", async ({ sites }) => {
  const body = "<h1>제목</h1><p>첫 문단</p><p>둘째 문단</p><hr/>";
  const frame = await sites.open();
  await sites.renderStyled(body, WEB_NOVEL_STYLE);
  await expect.poll(styleSheet(frame)).toBe(bookStyleCss(WEB_NOVEL_STYLE) + READER_STYLE);
  expect(await inEm(frame, "둘째 문단", "marginTop")).toBeCloseTo(1.14, 1);
  expect(await inEm(frame, "둘째 문단", "textIndent")).toBe(0);

  await sites.renderStyled(body, PAPER_BOOK_STYLE);
  await expect(frame.getByText("둘째 문단")).toHaveCSS("text-align", "justify");
  await expect(frame.getByText("제목", { exact: true })).toHaveCSS("text-align", "center");
  expect(await inEm(frame, "둘째 문단", "marginTop")).toBe(0);
  expect(await inEm(frame, "둘째 문단", "textIndent")).toBe(1);
});

test("작가가 문단에 준 정렬은 책 스타일보다 우선한다", async ({ sites }) => {
  const frame = await sites.open();
  const aligns = ["left", "center", "right", "justify"];
  const body = aligns.map((align) => `<p class="align-${align}">${align}</p>`).join("");
  for (const align of ["start", "left", "justify"] as const) {
    // biome-ignore-start lint/performance/noAwaitInLoops: 한 프레임에 차례로 그린다
    const style: BookStyle = { ...BASIC_STYLE, body: { ...BASIC_STYLE.body, align, indent: 2 } };
    await sites.renderStyled(`<p>그냥 ${align}</p>${body}`, style);
    await expect(frame.getByText(`그냥 ${align}`)).toHaveCSS("text-align", align);
    for (const given of aligns) {
      await expect(frame.getByText(given, { exact: true })).toHaveCSS("text-align", given);
    }
    expect(await inEm(frame, "center", "textIndent")).toBe(0);
    // biome-ignore-end lint/performance/noAwaitInLoops: 위에서 연 것을 닫는다
  }
});

test("양쪽 정렬에서도 작가가 다른 정렬을 준 문단은 어절을 지킨다", async ({ sites }) => {
  const frame = await sites.open();
  await sites.renderStyled(
    '<p>그냥</p><p class="align-center">가운데</p><p class="align-justify">양쪽</p>',
    PAPER_BOOK_STYLE,
  );
  await expect(frame.getByText("그냥")).toHaveCSS("word-break", "normal");
  await expect(frame.getByText("가운데")).toHaveCSS("word-break", "keep-all");
  await expect(frame.getByText("양쪽")).toHaveCSS("word-break", "normal");
});

test("제목 1 의 크기가 무엇이든 제목의 순서가 뒤집히지 않는다", async ({ sites }) => {
  const frame = await sites.open();
  for (const size of [1, 1.3, 1.5, 2, 2.2]) {
    // biome-ignore-start lint/performance/noAwaitInLoops: 한 프레임에 차례로 그린다
    const title = { ...WEB_NOVEL_STYLE.title, size };
    await sites.renderStyled(`<h1>큰 ${size}</h1><h2>중간</h2><h3>작은</h3>`, {
      ...WEB_NOVEL_STYLE,
      title,
    });
    await expect(frame.getByText(`큰 ${size}`)).toBeVisible();
    const sizes = await frame
      .locator("h1, h2, h3")
      .evaluateAll((all) => all.map((one) => Number.parseFloat(getComputedStyle(one).fontSize)));
    expect(sizes).toEqual(sizes.toSorted((a, b) => b - a));
    expect(sizes[0]).toBeCloseTo(size * 16, 1);
    // biome-ignore-end lint/performance/noAwaitInLoops: 위에서 연 것을 닫는다
  }
});

test("문단 간격과 들여쓰기는 인용, 목록, 캡션, 각주에 번지지 않는다", async ({ sites }) => {
  const body = { ...BASIC_STYLE.body, paragraphGap: 2, indent: 2 };
  const frame = await sites.open();
  await sites.renderStyled(
    `<p>본문 하나</p><p>본문 둘</p>
    <blockquote><p>인용 하나</p><p>인용 둘</p></blockquote>
    <ul><li><p>목록 하나</p><p>목록 둘</p></li></ul>
    <figure><figcaption>캡션</figcaption></figure>
    <aside epub:type="footnote" id="n"><p>각주 하나</p><p>각주 둘</p></aside>`,
    { ...BASIC_STYLE, body },
  );
  await expect(frame.getByText("본문 둘")).toBeVisible();
  const look = async (text: string) => [
    await inEm(frame, text, "marginTop"),
    await inEm(frame, text, "textIndent"),
  ];
  expect(await look("본문 둘")).toEqual([2.16, 2]);
  expect(await look("인용 둘")).toEqual([0, 1]);
  expect(await look("목록 둘")).toEqual([0, 0]);
  expect(await look("캡션")).toEqual([0, 0]);
  expect(await look("각주 둘")).toEqual([0, 0]);
});

test("장면 전환은 모양이 무엇이든 구분선이고 자리를 차지한다", async ({ sites }) => {
  const frame = await sites.open();
  const marks = { line: "none", stars: '"＊　＊　＊"', diamond: '"◆"', blank: "none" } as const;
  for (const [sceneBreak, mark] of Object.entries(marks)) {
    // biome-ignore-start lint/performance/noAwaitInLoops: 한 프레임에 차례로 그린다
    // 줄은 가장 좁고 문단 사이는 가장 넓어 장면 전환이 묻히기 쉬운 값.
    const body = { ...BASIC_STYLE.body, lineHeight: 1.4, paragraphGap: 2 };
    await sites.renderStyled(`<p>${sceneBreak} 앞</p><hr/><p>뒤</p><p>다음</p>`, {
      ...BASIC_STYLE,
      body,
      sceneBreak,
    });
    await expect(frame.getByText(`${sceneBreak} 앞`)).toBeVisible();
    await expect(frame.getByRole("separator")).toHaveCount(1);
    const drawn = await frame.locator("hr").evaluate((rule) => {
      const [before, after] = [rule.previousElementSibling, rule.nextElementSibling];
      const next = after?.nextElementSibling;
      return {
        gap:
          (next?.getBoundingClientRect().top ?? 0) - (after?.getBoundingClientRect().bottom ?? 0),
        content: getComputedStyle(rule, "::before").content,
        space:
          (after?.getBoundingClientRect().top ?? 0) - (before?.getBoundingClientRect().bottom ?? 0),
      };
    });
    expect(drawn.content).toBe(mark);
    // 문단 사이보다 글자 하나(16px)는 넓다.
    expect(drawn.gap).toBeGreaterThan(0);
    expect(drawn.space).toBeGreaterThanOrEqual(drawn.gap + 16);
    // biome-ignore-end lint/performance/noAwaitInLoops: 위에서 연 것을 닫는다
  }
});

test("스타일이 없거나 틀린 값이면 「기본」으로 그린다", async ({ sites }) => {
  const frame = await sites.open();
  const basic = bookStyleCss(BASIC_STYLE) + READER_STYLE;
  await sites.render("<p>없는 값</p>");
  await expect(frame.getByText("없는 값")).toBeVisible();
  await expect.poll(styleSheet(frame)).toBe(basic);

  await sites.renderStyled("<p>웹소설</p>", WEB_NOVEL_STYLE);
  await expect.poll(styleSheet(frame)).not.toBe(basic);
  const body = { ...WEB_NOVEL_STYLE.body, lineHeight: "1; } * { display: none" };
  await sites.renderStyled("<p>틀린 값</p>", { ...WEB_NOVEL_STYLE, body });
  await expect(frame.getByText("틀린 값")).toBeVisible();
  await expect.poll(styleSheet(frame)).toBe(basic);
});
