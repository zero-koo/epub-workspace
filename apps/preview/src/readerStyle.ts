/** 글꼴을 정하지 않은 책을 휴대폰의 리더 앱이 보이는 모습(docs/SCREENS.md §2.4). 기본 스타일 위에 얹는다. */
export const READER_STYLE = `:root {
  color-scheme: light;
  background: #ffffff;
  color: #18181b;
  font-family: system-ui, sans-serif;
  font-size: 16px;
}

:root[data-theme="dark"] {
  color-scheme: dark;
  background: #1e1f22;
  color: #e6e6e4;
}

body {
  margin: 0;
  padding: 24px 20px;
}

:focus-visible {
  outline: 2px solid;
  outline-offset: 2px;
}

body:focus {
  outline: none;
}

body:focus-visible::after {
  position: fixed;
  inset: 0;
  outline: 2px solid;
  outline-offset: -2px;
  pointer-events: none;
  content: "";
}
`;
