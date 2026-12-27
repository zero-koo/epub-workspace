// @vitest-environment jsdom
import { beforeEach, expect, it } from "vitest";
import { chooseTheme, currentTheme, THEME_SCRIPT } from "./theme.js";

/** 새로고침한 뒤 셸의 스크립트가 돈 것과 같다. */
function reload() {
  delete document.documentElement.dataset.theme;
  const script = document.createElement("script");
  script.textContent = THEME_SCRIPT;
  document.head.append(script);
}

beforeEach(() => {
  localStorage.clear();
  reload();
});

it("고르지 않았으면 기기 설정을 따른다", () => {
  expect(currentTheme()).toBe("system");
});

it.each(["light", "dark"] as const)("%s 를 고르면 새로고침 뒤에도 남는다", (theme) => {
  chooseTheme(theme);
  expect(currentTheme()).toBe(theme);
  reload();
  expect(currentTheme()).toBe(theme);
});

it("다시 기기 설정을 따르게 하면 고른 값이 남지 않는다", () => {
  chooseTheme("dark");
  chooseTheme("system");
  reload();
  expect(currentTheme()).toBe("system");
});

it("저장된 값이 망가졌으면 기기 설정을 따른다", () => {
  localStorage.setItem("theme", "purple");
  reload();
  expect(currentTheme()).toBe("system");
});
