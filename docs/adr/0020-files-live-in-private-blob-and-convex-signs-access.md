# ADR-0020 — 파일은 비공개 Vercel Blob 에 두고, Convex 만 자격 증명을 가지고 파일마다 서명 주소를 내준다

- **상태**: 수용됨 (ADR-0007 의 스테이징 경로와 스위퍼, ADR-0003 의 Postgres 부분을 뺀 나머지를 잇는다. ADR-0013 의 에셋 출처를 바꾼다)
- **날짜**: 2026-12-26
- **관련**: ADR-0003 · ADR-0007 · ADR-0012 · ADR-0013 · ADR-0018 · ADR-0021 · ADR-0023 · `docs/ARCHITECTURE.md` §5.3 · §7 · §8

## 맥락

오너가 구조 데이터는 Convex, 파일은 비공개 Vercel Blob 으로 정했다(2026-12-26). 표지, 본문 이미지, 폰트, 원본 EPUB, 내보낸 EPUB 이 대상이다. 저장소가 둘이라 파일과 행은 한 트랜잭션이 아니다.

2026-12-26 에 공식 문서에서 확인한 사실이다.

| 사실 | 출처 |
|---|---|
| 서명 주소는 경로 하나, 동작 하나(`get`, `head`, `put`, `delete`), 만료 시각에 묶인다. `put` 은 최대 크기와 형식도 묶고 Blob 이 집행한다. 형식은 경로의 확장자로 정하고, 확장자를 모를 때만 `Content-Type` 헤더를 읽는다. 경로 범위는 정확한 경로 하나 또는 저장소 전체(`*`)뿐이고 접두사 범위는 없다 | [Signed URLs](https://vercel.com/docs/vercel-blob/vercel-signed-urls) |
| 서명 재료를 받는 `issueSignedToken` 은 Blob API 를 부른다. 최대 7일까지 유효하다 | 같은 문서 |
| Vercel 밖에서 도는 코드는 `BLOB_READ_WRITE_TOKEN` 을 쓴다. 저장소 전체를 읽고 쓰는, 만료되지 않는 토큰이다 | [Blob](https://vercel.com/docs/vercel-blob#when-to-use-a-read-write-token), [Security](https://vercel.com/docs/vercel-blob/security) |
| 파일 하나는 5 TB 까지. 100 MB 를 넘으면 나눠 올리기를 권한다 | [Pricing and limits](https://vercel.com/docs/vercel-blob/usage-and-pricing#size-limits) |
| 같은 경로에 다시 쓰면 기본으로 실패한다. 없는 파일을 지워도 성공한다. 지운 뒤 CDN 에 최대 60초 남는다 | [Blob](https://vercel.com/docs/vercel-blob), [SDK](https://vercel.com/docs/vercel-blob/using-blob-sdk#del) |
| `head()` 는 크기, 형식, ETag 를 준다. 내용 해시는 주지 않는다 | [SDK](https://vercel.com/docs/vercel-blob/using-blob-sdk#head) |
| 자체 백업이 없다. 지운 파일은 되살릴 수 없다 | [Examples](https://vercel.com/docs/vercel-blob/examples#backups) |
| Hobby 는 월 1 GB, 고급 작업(올리기, 목록) 2 000번, 전송 10 GB 다. 넘으면 30일 동안 Blob 을 쓸 수 없다 | [Pricing and limits](https://vercel.com/docs/vercel-blob/usage-and-pricing#hobby) |
| `@vercel/blob` 3.0.1 은 Node 22 이상을 요구한다. Convex 의 Node action 은 Node 22, 24, 26 을 지원한다 | [npm](https://www.npmjs.com/package/@vercel/blob), [Runtimes](https://docs.convex.dev/functions/runtimes) |

## 결정

1. **Blob 자격 증명은 Convex 배포의 환경 변수에만 둔다.** 편집기와 작업자 Vercel 프로젝트는 Blob 저장소에 연결하지 않는다. `@vercel/blob` 을 부르는 곳은 Convex 의 `blob-store` 모듈 하나다. Node 런타임 action 에서 돈다.
2. **Convex action 이 확인하고 서명한다.** 소유자(ADR-0019)나 작업 토큰(ADR-0021)을 확인한 action 이 파일 하나의 동작 하나에만 듣는 주소를 만든다. 브라우저와 작업자는 그 주소로 Blob 과 바로 주고받는다. 바이트는 Convex 를 지나가지 않는다. 예외는 편집기가 올린 이미지와 폰트를 등록할 때 형식을 확인하려고 앞 1 MB 를 읽는 것뿐이다.
3. **행이 파일보다 먼저 생긴다.** 올리기 주소를 내주기 전에 `files` 행을 `reserved` 로 만든다. 경로는 `files/{fileId}.{확장자}` 다. 스테이징 경로는 없다. 그래서 Blob 에 있는 모든 파일은 행이 있고, 목록을 훑지 않아도 버려진 파일을 찾는다.
4. **올리기 주소는 좁게 묶는다.** 경로 하나, 형식 하나, 신고한 크기 이하, 덮어쓰기 금지, 무작위 접미사 금지. 브라우저용은 10분, 작업자용은 작업 마감까지다. 신고한 크기는 그 순간 사용량에 잡힌다.
5. **등록은 서버가 확인한 뒤에만 된다.** 등록 action 이 `head()` 로 크기와 ETag 를 확인한다. 작업자가 올린 파일도 같다. 브라우저가 올린 이미지와 폰트는 앞 1 MB 를 읽어 형식도 본다. 그 뒤 mutation 이 `reserved` 를 `stored` 로 바꾼다. Blob 의 완료 콜백은 쓰지 않는다.
6. **해시는 서버가 계산한다.** 원본 EPUB 은 작업자가 첫 단계에서, 내보낸 EPUB 은 작업자가 만들면서 계산한다. 클라이언트가 보낸 해시는 받지 않는다.
7. **읽기 주소는 15분이다.** 내줄 때마다 소유를 확인하고 action 이 새로 만든다. 쿼리로 주지 않는다. 구독 중인 쿼리는 시간이 지나도 다시 돌지 않는다.
8. **지우기는 행에 먼저 적는다.** mutation 이 파일을 `deleting` 으로 바꾸면 그 파일을 가리키는 행도 함께 없어진다. 그 다음 action 이 Blob 에서 지우고, 성공해야 `files` 행이 없어진다. 실패하면 간격을 늘려 가며 끝날 때까지 다시 한다(ADR-0023).
9. **지우는 시각은 올리기 주소가 죽은 뒤다.** 올리기 주소가 아직 살아 있으면 만료 1시간 뒤에 지운다. 먼저 지우면 같은 주소로 다시 올릴 수 있기 때문이다. 10 MB 까지 보니 만료 뒤에 끝나는 올리기는 Blob 이 거절했다(아래 「실제 저장소에서 확인한 것」). 1시간은 필요보다 긴 여유지만 짧게 줄여 얻는 것이 적어 둔다.
10. **개발과 운영은 Blob 저장소가 다르다.** 지금 있는 `epub-editor-blob`(싱가포르)은 운영용이다. 개발용은 같은 리전에 따로 만든다.

본문 이미지의 수명은 참조로 정한다. 저장할 때 참조 색인을 본문에 맞추고, 마지막 참조가 사라지면 `orphanedAt` 을 찍고, 30일이 지나면 지운다. 참조를 가지는 것은 현재 본문, `autosave` 가 아닌 모든 버전(수동 저장과 가져온 첫 본문), 프로젝트 표지다. zk-note ADR-0019 와 같다.

## ADR-0003 과 ADR-0007 에서 남는 것과 바뀌는 것

| 원래 결정 | 지금 |
|---|---|
| 0003: 바이너리는 비공개 Vercel Blob | 남는다 |
| 0003: Blob 을 부르는 곳은 모듈 하나 | 남는다. `asset-store` 패키지가 아니라 Convex 의 `blob-store` 다 |
| 0003: 텍스트는 Neon Postgres, `project-store` | 대체됨(ADR-0018) |
| 0007: 브라우저가 Blob 에 바로 올린다 | 남는다 |
| 0007: 경로·크기·덮어쓰기 금지·10분에 묶인 토큰 | 남는다. 클라이언트 토큰이 아니라 서명 주소다 |
| 0007: 서버가 계산한 해시만 믿는다 | 남는다. 클라이언트 해시와 비교하던 단계는 없앤다 |
| 0007: 해시가 맞으면 쓰기 토큰을 무효화 | 없앤다. 덮어쓰기 금지와 ETag 확인이 대신한다 |
| 0007: `imports/_staging/` 경로 | 없앤다. 상태는 경로가 아니라 `files` 행에 있다 |
| 0007: 세 조건 스위퍼와 advisory lock | 없앤다. `files` 행 하나의 상태 전이가 대신한다 |

## 근거

- **Convex 가 서명하는 이유.** 소유자 확인과 작업 토큰 확인이 이미 Convex 에 있다. Vercel 함수가 서명하면 그 함수가 Convex 에 소유자를 다시 물어야 하고, 예약 정리를 위해 Convex 가 부를 수 있는 삭제 창구와 공유 비밀이 하나 더 필요하다. 자격 증명은 짧아지지만 지킬 곳은 는다.
- **작업자는 저장소 열쇠가 없다.** 악성 EPUB 이 작업자를 뚫어도 손에 쥔 것은 그 작업의 파일에만 듣는 주소다. 검증 중인 다른 책의 Sandbox 를 여는 권한도 있다(ADR-0025). epubcheck 러너는 그 주소도 받지 않는다(ADR-0012).
- **잠금이 필요 없다.** 등록은 `reserved → stored`, 정리는 `reserved → deleting` 이다. 둘 다 같은 행을 고치는 mutation 이라 하나만 이긴다. 진 쪽은 아무것도 하지 않는다.
- **어긋나도 한 방향이다.** 행이 먼저 생기고 나중에 없어지므로, 도중에 멈추면 파일이 늦게 지워질 뿐 행이 없는 파일을 가리키지 않는다.
- **완료 콜백을 쓰지 않는 이유.** 브라우저가 등록을 부르지 않은 업로드는 어차피 버려진 업로드로 정리된다. 콜백을 더하면 길이 둘이 되고 로컬 개발에서는 콜백이 닿지 않는다.

## 고려한 대안

| 대안 | 버린 이유 |
|---|---|
| Convex File Storage(PR #17) | 오너가 Blob 을 골랐다. 만료되는 주소가 없어 100 MiB 까지인 HTTP action 으로 직접 내줘야 했다 |
| 편집기의 Vercel 함수가 OIDC 로 서명 | 만료되지 않는 토큰을 없앤다. 대신 위에 적은 왕복과 삭제 창구가 는다. 토큰 유출이 현실이 되면 첫 번째 후보다 |
| Blob 의 TTL 로 버려진 업로드를 지움 | 등록할 때 TTL 을 풀어야 하고, 풀기에 실패하면 작가의 파일이 지워진다. 실패가 안전한 쪽이 아니다 |
| Blob 목록을 훑어 정리 | 행이 먼저 생기므로 필요 없다. 목록은 어긋남을 알아보는 점검에만 쓴다(ADR-0023) |

## 받아들이는 대가

- **나눠 올리지 않는다.** `@vercel/blob` 3.0.1 의 `presignUrl` 은 `put` 에 단일 PUT 주소만 만든다(패키지 코드에서 확인). 문서는 100 MB 를 넘으면 나눠 올리기를 권하지만 큰 파일은 내보낸 EPUB 뿐이고 같은 리전의 작업자가 올린다. 실패하면 처음부터 다시 올린다.
- **Convex 환경 변수에 만료되지 않는 토큰이 있다.** 새면 저장소 전체가 열린다. Convex 는 이미 모든 원고를 가지므로 신뢰 범위가 새로 넓어지지는 않는다. 교체 절차를 런북에 적는다.
- 같은 배포의 Node action 은 모두 그 토큰을 읽을 수 있다. 그래서 신뢰할 수 없는 SVG 를 DOM 으로 여는 일은 Convex 가 아니라 작업자가 한다(`docs/ARCHITECTURE.md` §8.1).
- 주소마다 Blob API 를 한 번 부른다. 이미지가 많은 챕터를 열 때 그만큼 늦다.
- 파일 백업이 없다. Convex 백업은 행만 담는다(`docs/REQUIREMENTS.md` §11.1).
- 올리고 등록하지 않은 파일은 최대 약 2시간 10분 남는다(만료 10분 + 유예 1시간 + 한 시간에 한 번 도는 정리).

## 실제 저장소에서 확인한 것

2026-12-26 에 개발용 배포(`giant-jackal-479`)와 개발용 저장소(`epub-editor-blob-dev`)에서 확인했다. 「따로」라고 적지 않은 것은 `packages/backend/scripts/verify-live.ts` 로 다시 볼 수 있다. 시간은 한국의 개발자 컴퓨터에서 쟀다.

| 확인한 것 | 결과 |
|---|---|
| `@vercel/blob` 3.0.1 이 Convex 의 Node 24 action 에서 도는가 | 돈다. 서명, `head`, 앞부분 읽기, 지우기, 목록이 모두 된다 |
| 저장 한도(ADR-0018) | 1 000 000바이트 본문이 저장되고 다시 읽은 값이 같다. 1바이트 더 크면 `body-too-large` 다. 챕터 1 000개 목록을 약 0.33초에 읽는다 |
| 단일 PUT 의 크기 | 80 MB 와 300 MB 가 올라가고 15분 주소로 받은 sha256 이 같다. 둘을 함께 올려 회선을 나눠 쓴 채로 33~37초와 80~81초가 걸렸다. 300 MB 를 넘는 크기는 보지 않았다 |
| 만료, 서명, 경로 | 만료된 주소, 경로나 서명을 바꾼 주소는 올리기와 읽기 모두 403 이다. 서명 없는 읽기도 403 이다 |
| 최대 크기 | 신고보다 1바이트만 커도 403 이다. 크기를 알리지 않고 보내거나 주소의 상한을 고쳐도 같다. 파일은 생기지 않는다 |
| 형식 | `Content-Type: text/html` 로 `.png` 경로에 올리면 **거절하지 않고** `image/png` 로 남긴다. `x-content-type` 헤더로 다른 형식을 말하면 403 이다. 바이트는 보지 않는다. PNG 라고 신고한 HTML 은 등록 action 이 `file-type-mismatch` 로 거절한다 |
| 덮어쓰기 | 같은 주소, 덮어쓰기 헤더를 붙인 요청, 같은 경로의 새 주소가 모두 400 이고 ETag 가 그대로다 |
| 만료 전에 시작해 만료 뒤에 끝난 올리기 | **거절한다.** 1 MB 와 10 MB 를 만료 7.9초 전에 보내기 시작해 각각 만료 12초, 23초 뒤에 답을 받았다. 둘 다 403 이고 파일이 없다. 같은 10 MB 를 같은 속도로 보내도 만료 전에 끝나면 된다. 더 큰 파일은 보지 않았다 |
| 서명된 비공개 주소의 헤더 | `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; media-src 'self'; style-src 'unsafe-inline'; img-src 'self'`, `Access-Control-Allow-Origin: *`, `Content-Disposition: attachment`, `Cache-Control: private`. PNG, SVG, WOFF2, EPUB 이 같다. `Cross-Origin-Resource-Policy` 는 없다 |
| 미리보기 iframe | ADR-0013 의 CSP 를 붙인 다른 출처의 `sandbox` iframe(출처 `null`)에서 폰트와 이미지가 열린다. Chromium 과 WebKit 에서 화면으로 봤다. 서명을 망가뜨린 주소는 둘 다 열리지 않는다. 따로 한 번 봤다 |
| 연결하지 않은 프로젝트의 OIDC 토큰 | `epub-worker` 의 개발 환경 토큰으로 목록, `head`, 읽기, 쓰기, 서명, 지우기가 모두 거절된다. 답이 `Not authorized` 로, 망가진 토큰의 `Invalid token` 과 다르다. 그래서 토큰은 알아보고 권한이 없어 거절한 것으로 본다. 따로 한 번 봤다 |
| 이미지 50개의 주소를 받는 시간 | 중앙값 1.0초(0.9~1.7초, 5번씩 두 번 실행). 1개는 0.43초, 로그인만 확인하는 쿼리는 0.15초다. Convex 로그에서 따로 보니 50개를 서명하는 데 0.75~0.92초, 1개에 0.26~0.31초를 썼다. 처음 부를 때는 1개에도 1.4초가 걸렸다 |

**찾은 문제.** 작가 한 명이 올리기 주소를 한꺼번에 요청하면 일부가 실패한다. `assets.requestUpload` 가 모두 `ownerUsage` 의 한 행을 고치고, Convex 가 스스로 다시 해도 이기지 못한 것이 오류로 끝난다. 따로 세 번씩 재니 동시에 5개까지는 실패가 없었고, 10개에서 0~1개, 20개에서 1~2개, 50개에서 22~23개가 실패했다. 화면이 동시에 5개까지만 요청하거나, 여러 파일을 한 mutation 에서 예약해야 한다. `reserveFiles` 는 이미 여러 파일을 한 번에 받는다.

## 확인하지 못한 것

- 배포된 Vercel 함수가 받는 운영 환경의 OIDC 토큰. 계정의 하루 배포 한도가 차서 개발 환경 토큰으로만 확인했다. 작업자를 처음 배포할 때 본다.
- 기본 Convex 런타임에서도 `@vercel/blob` 이 도는지. 브라우저용 묶음에 Node 전용 모듈이 없어 가능성은 있지만 Node 런타임으로 충분하다.

## 이 결정을 뒤집어야 할 신호

- 서명된 비공개 주소의 헤더가 ADR-0013 의 조건을 만족하지 않는 경우. 파일을 내주는 Vercel 프로젝트를 따로 두고 헤더를 직접 붙인다.
- 연결하지 않은 프로젝트의 OIDC 토큰이 통하는 경우. 작업자를 다른 Vercel 팀으로 옮긴다.
- 서명 왕복 때문에 챕터를 여는 시간이 눈에 띄게 느려지는 경우. 서명 재료를 Convex 안에서 잠시 재사용한다.
