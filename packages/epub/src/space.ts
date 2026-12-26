const SPACES = new Set(" \t\r\n");

/** XML 이 공백으로 보는 네 글자만 앞뒤에서 뗀다. 정규식으로는 공백이 길게 이어진 입력에서 시간이 제곱으로 는다. */
export function trimSpace(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && SPACES.has(text.charAt(start))) {
    start += 1;
  }
  while (end > start && SPACES.has(text.charAt(end - 1))) {
    end -= 1;
  }
  return text.slice(start, end);
}
