/** HTML 이 한 칸으로 합치는 공백. 줄바꿈 없는 공백과 전각 공백은 글자로 남는다. */
const COLLAPSIBLE = /[ \t\n\r]+/gu;
const BLANK = /^[ \t\n\r]*$/u;
const FRAGILE = /^ | $| {2}|[\t\n\r]/u;

export const isBlank = (text: string) => BLANK.test(text);

export const collapse = (text: string) => text.replaceAll(COLLAPSIBLE, " ");

/** 한 줄의 글을 HTML 로 적으면 공백을 잃는가. */
export const losesWhitespace = (line: string) => FRAGILE.test(line);

export const PRESERVE = "white-space: pre-wrap";

/** `style` 속성에서 `white-space` 가 공백을 그대로 두라고 하는 값. */
export const PRESERVING: ReadonlySet<string> = new Set(["pre", "pre-wrap", "break-spaces"]);
