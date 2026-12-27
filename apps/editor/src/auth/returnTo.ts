/**
 * 로그인한 뒤 돌아갈 주소. Google 에서 돌아오는 곳은 `SITE_URL` 하나라서 이 탭의 `sessionStorage` 에 둔다
 * (docs/SCREENS.md §1).
 */

const KEY = "returnTo";
const HOME = "/";
/** 상대 주소를 풀어 볼 바탕. 다른 사이트로 풀리는지만 본다. */
const HERE = "https://here.invalid";

/** 이 사이트 안의 주소만 그대로 주고, 나머지는 서재로 보낸다. */
export function safeReturnTo(value: string | null): string {
  if (!(value?.startsWith("/") && URL.canParse(value, HERE))) {
    return HOME;
  }
  // 앞 글자만 보면 브라우저가 `//evil.example` 로 읽는 `/\t/evil.example` 과 `/.//evil.example` 을 놓친다.
  const { origin, pathname, search, hash } = new URL(value, HERE);
  return origin === HERE && !pathname.startsWith("//") ? pathname + search + hash : HOME;
}

export const rememberReturnTo = (href: string): void => sessionStorage.setItem(KEY, href);

export const rememberedReturnTo = (): string => safeReturnTo(sessionStorage.getItem(KEY));

export const forgetReturnTo = (): void => sessionStorage.removeItem(KEY);
