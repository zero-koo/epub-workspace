# ADR-0020 — 파일은 Convex File Storage 에 두고, 우리가 서명한 15분 주소로만 내준다

- **상태**: 수용됨 (ADR-0007 을 대체한다. ADR-0013 의 에셋 출처를 바꾼다)
- **날짜**: 2026-12-22
- **관련**: ADR-0013 · ADR-0018 · ADR-0023 · `docs/ARCHITECTURE.md` §5.3 · §8 · zk-note ADR-0019

## 맥락

표지, 본문 이미지, 폰트, 원본 EPUB, 내보낸 EPUB 을 둘 곳이 필요하다. Convex File Storage 의 성질은 2026-12-22 에 공식 문서로 확인했다.

| 성질 | 값 | 출처 |
|---|---|---|
| 파일 하나의 크기 | 제한 없음. 업로드 POST 는 2분 안에 끝나야 한다 | [Uploading files](https://docs.convex.dev/file-storage/upload-files) |
| 업로드 주소 | 1시간 뒤 만료 | 같은 문서 |
| 메타데이터 | 서버가 `sha256`, `size`, `contentType` 을 기록 | [File metadata](https://docs.convex.dev/file-storage/file-metadata) |
| 파일 주소(`getUrl`) | 만료되지 않는다. 주소를 아는 사람은 누구나 받는다. 막으려면 파일을 지워야 한다 | [Serving files](https://docs.convex.dev/file-storage/serve-files) |
| HTTP action 응답 | 100 MiB. 메모리는 64 MiB 라 큰 파일은 스트리밍해야 한다 | [HTTP actions](https://docs.convex.dev/functions/http-actions) |
| mutation 안에서 읽는 파일 | 10개, 합계 16 MiB | [Limits](https://docs.convex.dev/production/state/limits) |

ADR-0007 의 장치 대부분은 Blob 에 경로로 쓰는 데서 나왔다. 경로를 덮을 수 있어서 다시 해시하고 토큰을 무효화했고, 옮길 수 없어서 스테이징 경로를 뒀다. Convex 의 파일은 id 로 가리키고 덮어쓸 수 없다.

## 결정

1. **업로드.** 소유자 mutation 이 업로드 주소를 만든다. 브라우저가 그 주소로 바로 올리고 받은 id 를 등록 mutation 에 넘긴다. 등록이 크기, 형식, 한도를 확인한 뒤에만 `assets` 행이 생긴다. 확인에 실패하면 파일을 지운다. 이미 다른 행이 가리키는 파일은 거절한다.
2. **해시는 Convex 가 기록한 `sha256` 을 쓴다.** 클라이언트가 해시를 보내지 않는다.
3. **`getUrl` 주소를 브라우저에 주지 않는다.** 브라우저에는 15분 뒤 만료되는 서명을 붙인 우리 HTTP action 주소를 준다. HTTP action 이 서명을 확인하고 파일을 흘려보낸다. 주소는 mutation 이 만든다. 쿼리는 시각이 바뀌어도 다시 돌지 않아([Best practices](https://docs.convex.dev/understanding/best-practices/#date-in-queries)) 만료된 주소를 계속 돌려줄 수 있다. 화면은 만료되기 전에 새 주소를 받는다.
4. **에셋 출처는 배포의 HTTP action 도메인(`<deployment>.convex.site`)이다.** 편집기와 다른 사이트라는 ADR-0013 의 조건을 지킨다. OAuth 콜백도 같은 도메인을 쓰므로 응답마다 `nosniff` 와 `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox` 를 붙인다.
5. **본문 이미지는 참조가 있는 동안 산다.** 저장할 때 참조 색인을 본문에 맞춘다. 에셋은 `orphanedAt` 이 찍힌 채로 등록되고, 참조가 생기면 지워진다. 마지막 참조가 사라지면 다시 찍는다. 찍힌 지 30일이 지나면 예약 작업이 지운다. zk-note ADR-0019 와 같다. 참조를 가지는 것은 현재 본문, 지우지 않는 버전(수동 저장, 가져오기 전 덮어쓰기 기록), 프로젝트 표지다.
6. **등록되지 않은 업로드는 24시간 뒤 예약 작업이 지운다.**

## 근거

- 서버가 대용량 업로드 경로에서 빠진다는 ADR-0007 의 이점은 그대로다.
- 파일을 덮을 수 없으므로 업로드와 파싱 사이에 바이트를 바꾸는 공격이 성립하지 않는다.
- 만료되지 않는 주소는 15분 링크 정책(`docs/REQUIREMENTS.md` §6)과 맞지 않는다. 원고가 든 EPUB 에는 받아들일 수 없다.
- 자동 저장 버전은 밀려난 뒤 길어야 7일이라 30일 유예 안에 사라진다. 그래서 참조를 만들지 않아도 이미지가 먼저 없어지지 않는다.

## 고려한 대안

| 대안 | 버린 이유 |
|---|---|
| Vercel Blob 유지 | 서명 주소가 기본으로 있지만 저장소가 둘로 나뉘고, 두 곳에 걸친 정리가 다시 필요하다 |
| Cloudflare R2 컴포넌트 | 만료 주소를 준다. 계정과 자격 증명이 하나 더 는다. 아래 신호가 오면 첫 번째 후보다 |
| `getUrl` 주소를 그대로 씀 | 만료가 없다 |

## 받아들이는 대가

- **내려받는 파일이 100 MiB 를 넘을 수 없다.** 그래서 내보낸 EPUB 에도 상한이 필요하다. 값은 미정이다(`docs/REQUIREMENTS.md` §11).
- **업로드 주소는 크기를 제한하지 못한다.** 큰 파일을 올리고 등록하지 않으면 최대 약 48시간 남는다. 업로드 주소 발급 횟수를 작가별로 제한한다.
- 80 MB 를 2분 안에 올리려면 업로드 속도가 약 5.3 Mbps 이상이어야 한다(계산값). 느린 회선에서는 실패한다.
- 파일을 내줄 때마다 함수 호출과 전송량이 든다.
- 100 MiB 가까운 파일을 HTTP action 으로 흘려보내는 것은 아직 확인하지 않았다. Phase 1 티켓에서 실제 배포로 확인한다.

## 이 결정을 뒤집어야 할 신호

- 100 MiB 스트리밍이 실제로 되지 않거나, 그보다 큰 EPUB 을 내보내야 하는 경우. 파일만 R2 로 옮긴다.
