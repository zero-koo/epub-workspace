import { Link } from "@tanstack/react-router";

/** 지운 것과 남의 것을 구별해 알리지 않는다(docs/SCREENS.md §3.1). */
export function NotFound() {
  return (
    <main className="p-6">
      <h1 className="font-semibold text-title">찾을 수 없습니다.</h1>
      <p className="mt-2 text-muted">지웠거나 볼 수 없는 책입니다.</p>
      <Link className="mt-4 inline-block underline" to="/">
        서재로
      </Link>
    </main>
  );
}

/** 라우터의 기본 화면은 오류의 글을 그대로 보인다. 여기서는 보이지 않는다. */
export function Failed() {
  return (
    <main className="p-6">
      <h1 className="font-semibold text-title">문제가 생겼습니다.</h1>
      <p className="mt-2 text-muted">잠시 뒤에 다시 시도해 주세요.</p>
      <a className="mt-4 inline-block underline" href="/">
        서재로
      </a>
    </main>
  );
}
