import { expect } from "@playwright/test";
import { it as test } from "./sites.js";

const lines = (count: number, text = "문단") =>
  Array.from({ length: count }, (_, at) => `<p>${at}번째 ${text}</p>`).join("");

test("다시 그려도 밀어 둔 자리가 그대로고 이미지를 다시 받지 않는다", async ({ sites }) => {
  const image = (name: string) =>
    `<figure><img src="${sites.assets.origin}/${name}.png" alt="${name}"/></figure>`;
  const before = `${image("a")}${image("b")}${image("a")}${lines(200)}`;
  const frame = await sites.open();
  await sites.render(before);
  const html = frame.locator("html");
  const place = async () => await html.evaluate(() => scrollY);
  await expect
    .poll(
      async () => await html.evaluate(() => [...document.images].every(({ height }) => height > 0)),
    )
    .toBe(true);
  await html.evaluate(() => scrollTo(0, 3000));
  const received = [...sites.assets.requests];

  await sites.render(before.replace("199번째 문단", "고친 문단").replace('alt="b"', 'alt="새 글"'));

  await expect(frame.getByText("고친 문단")).toHaveCount(1);
  await expect(frame.getByAltText("새 글")).toHaveCount(1);
  expect(await place()).toBe(3000);
  await html.evaluate(
    async () =>
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  expect(await place()).toBe(3000);
  expect(sites.assets.requests).toEqual(received);
  await expect(frame.locator("img")).toHaveCount(3);
});

test("다른 챕터로 바꾸면 맨 위에서 보인다", async ({ sites }) => {
  const frame = await sites.open();
  await sites.render(lines(200), "light", "c1");
  const html = frame.locator("html");
  await expect(frame.getByText("199번째 문단")).toHaveCount(1);
  await html.evaluate(() => scrollTo(0, 3000));

  await sites.render(lines(200, "다음 챕터의 문단"), "light", "c2");

  await expect(frame.getByText("0번째 다음 챕터의 문단", { exact: true })).toBeInViewport();
  expect(await html.evaluate(() => scrollY)).toBe(0);
});

test("각주 참조를 누르면 틀 안에서 각주로 간다", async ({ page, sites }) => {
  const frame = await sites.open();
  await sites.render(
    `<p>글<a epub:type="noteref" href="#각주 1">1</a></p>${lines(200)}
    <aside epub:type="footnote" id="각주 1"><p>각주의 글</p></aside>${lines(50)}`,
  );
  const note = frame.getByText("각주의 글");
  await expect(note).not.toBeInViewport();
  const history = await page.evaluate("history.length");

  await frame.getByRole("link", { name: "1", exact: true }).click();

  await expect(note).toBeInViewport();
  expect(await page.evaluate("history.length")).toBe(history);
});

test("키보드로 들어가 밀고, 각주로 가고, 나온다", async ({ browserName, page, sites }) => {
  // macOS 의 Safari 는 처음 설정에서 `Tab` 이 링크를 지나친다. 링크까지 가는 키는 `Option+Tab` 이다.
  const tab = browserName === "webkit" ? "Alt+Tab" : "Tab";
  const frame = await sites.open();
  await page.evaluate(() => {
    document.querySelector("iframe")?.insertAdjacentHTML("afterend", "<button>다음</button>");
  });
  await sites.render(
    `<p><a href="https://example.com/">바깥 링크</a><a epub:type="noteref" href="#n">주</a></p>${lines(200)}
    <aside id="n"><p>각주의 글</p></aside>`,
  );
  await expect(frame.getByText("각주의 글")).toHaveCount(1);
  const place = async () => await frame.locator("html").evaluate(() => scrollY);

  await page.keyboard.press(tab);
  await page.keyboard.press("ArrowDown");
  await expect.poll(place).toBeGreaterThan(0);
  await page.keyboard.press(tab);
  await expect(frame.getByRole("link", { name: "주", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(frame.getByText("각주의 글")).toBeInViewport();
  await page.keyboard.press(tab);
  await expect(page.getByRole("button", { name: "다음" })).toBeFocused();
});

test("받지 못한 이미지를 편집기에 알리고 대체 텍스트를 보인다", async ({ sites }) => {
  const src = `${sites.assets.origin}/missing.png?token=1&amp;x=2`;
  const frame = await sites.open();
  await sites.render(`<img src="${src}" alt="바다"/>`);

  await expect
    .poll(sites.messages)
    .toContainEqual({ type: "image-error", src: src.replace("&amp;", "&") });
  await expect(frame.getByRole("img", { name: "바다" })).toBeVisible();
});

test("고른 화면의 색과 책의 언어를 따른다", async ({ sites }) => {
  const frame = await sites.open();
  const html = frame.locator("html");
  await sites.render("<p>글</p>", "dark");
  await expect(html).toHaveCSS("background-color", "rgb(30, 31, 34)");
  await expect(html).toHaveCSS("color", "rgb(230, 230, 228)");
  await sites.render("<p>글</p>", "light");
  await expect(html).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(html).toHaveAttribute("lang", "ko");
});
