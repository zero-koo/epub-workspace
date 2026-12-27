/** 이 기기에서 고른 화면색(docs/SCREENS.md §2.3). 고르지 않았으면 기기 설정을 따른다. */

export type Theme = "system" | "light" | "dark";

const KEY = "theme";

/**
 * 셸의 `<head>` 에서 첫 그림보다 먼저 돈다. `data-theme` 이 없으면 styles.css 의 `color-scheme` 이 기기 설정을 따른다.
 * 바꾸면 CSP 의 해시도 바뀌지만 빌드가 새로 적는다.
 */
export const THEME_SCRIPT = `try{const t=localStorage.getItem("${KEY}");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch{}`;

export function currentTheme(): Theme {
  const { theme } = document.documentElement.dataset;
  return theme === "light" || theme === "dark" ? theme : "system";
}

export function chooseTheme(theme: Theme): void {
  if (theme === "system") {
    delete document.documentElement.dataset.theme;
    localStorage.removeItem(KEY);
  } else {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem(KEY, theme);
  }
}
