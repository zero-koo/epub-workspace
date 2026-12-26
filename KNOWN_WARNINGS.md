# 알려진 epubcheck 경고

테스트가 우리 EPUB 픽스처를 epubcheck 로 검증할 때 나와도 되는 경고다. 여기 없는 경고가 나오면 테스트가 실패한다. 오류는 적어도 통과하지 못한다.

- 줄을 더하려면 PR 에 근거를 적는다. epubcheck 를 올릴 때 다시 본다.
- `rule_id` 는 epubcheck 의 규칙 id, `fixture` 는 픽스처의 파일 이름, `reason` 은 고치지 않는 이유다.
- `packages/epub-validate/src/knownWarnings.ts` 가 표를 읽는다. 칸 안에 `|` 를 쓰지 않는다.

| rule_id | fixture | reason |
|---|---|---|
| NAV-011 | reordered-toc.epub | 가져온 책의 목차는 순서가 스파인과 다를 수 있다. 작가나 출판사가 정한 순서라 바꾸지 않는다. 리더 앱에서는 준 순서대로 보이고 이동한다. |
| NAV-011 | random-book.epub | `reordered-toc.epub` 과 같다. 생성기가 목차의 순서를 일부러 섞는다. |
| PKG-010 | with-images.epub | 파일 이름에 빈칸이 있는 책을 흉내 낸 입력이다. 만든 책의 이름은 `built/with-images.epub` 이라 이 줄이 가리지 않는다. |
