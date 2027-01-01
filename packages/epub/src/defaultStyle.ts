/**
 * 모든 챕터에 붙는 기본 스타일. 미리보기가 같은 것을 써야 작가가 본 대로 내보내진다(ADR-0004). 브라우저가 `@epub/epub/default-style`
 * 로 가져다 쓰므로 이 파일은 아무것도 import 하지 않는다.
 *
 * 글꼴, 글자 크기, 색은 독자가 리더 앱에서 고르게 정하지 않는다.
 */
export const DEFAULT_STYLE = `body {
  line-height: 1.8;
  word-break: keep-all;
  overflow-wrap: break-word;
}

p {
  margin: 0;
  text-indent: 1em;
}

h1, h2, h3 {
  margin: 2em 0 1em;
  line-height: 1.4;
  break-after: avoid;
}

hr {
  width: 30%;
  margin: 2em auto;
  border: 0;
  border-top: 1px solid;
}

blockquote {
  margin: 1em 2em;
}

ul, ol {
  margin: 1em 0;
  padding-left: 2em;
}

sub, sup {
  line-height: 0;
}

.align-left {
  text-align: left;
}

.align-center {
  text-align: center;
  text-indent: 0;
}

.align-right {
  text-align: right;
  text-indent: 0;
}

.align-justify {
  text-align: justify;
}

li > p, figcaption, aside p {
  text-indent: 0;
}

figure {
  margin: 1em 0;
  text-align: center;
  break-inside: avoid;
}

img {
  max-width: 100%;
  max-height: 90vh;
}

figcaption, aside {
  font-size: 0.85em;
}

aside {
  margin: 1em 0;
}

rt {
  font-size: 0.5em;
}
`;
