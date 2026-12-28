# ADR-0021 — EPUB 파싱·빌드·검증은 Vercel 함수가 하고, 작업의 상태와 결과는 Convex 가 가진다

- **상태**: 수용됨 (ADR-0006 을 대체한다. ADR-0012 의 호출 방식을 바꾼다)
- **날짜**: 2026-12-26
- **관련**: ADR-0001 · ADR-0011 · ADR-0012 · ADR-0018 · ADR-0020 · `docs/ARCHITECTURE.md` §7 · §10

## 맥락

가져오기는 압축 80 MB, 해제 200 MB 까지 받고 epubcheck 는 JVM 이 필요하다. 2026-12-26 에 확인한 한도는 다음과 같다.

| | Convex 기본 런타임 | Convex Node 런타임 | Vercel 함수 |
|---|---|---|---|
| 메모리 | 64 MiB | 512 MiB, 설정하면 2048 MiB | Hobby 2 GB, Pro 4 GB |
| 실행 시간 | 30분 | 25분 | Hobby 300초, Pro 800초(1800초는 베타) |
| JVM | 문서에 없음 | 문서에 없음 | 기본 없음. 함께 묶거나 컨테이너(베타)를 써야 한다 |
| 요청 본문 | 인자 16 MiB | 인자 5 MiB | 4.5 MB(20 MiB 는 베타) |

출처는 [Convex Limits](https://docs.convex.dev/production/state/limits), [Convex Actions](https://docs.convex.dev/functions/actions), [Vercel Functions Limits](https://vercel.com/docs/functions/limitations) 다.

Convex Node 런타임을 2 GB 로 올리면 파싱과 빌드는 들어갈 수도 있다. epubcheck 는 JVM 을 쓸 방법이 문서에 없다.

## 결정

1. **가져오기와 내보내기는 크기와 상관없이 항상 비동기다.** ADR-0006 의 결정을 그대로 잇는다. 동기 모드는 없다.
2. **Convex 가 작업을 소유한다.** 시작 mutation 이 `imports` / `exports` 행을 만들고 작업자를 부르는 action 을 예약한다. 브라우저는 그 행을 구독한다. 폴링과 SSE 는 없다.
3. **Vercel 함수가 일한다.** 바로 202 로 답하고 뒤에서 이어서 처리한다. 파일은 요청 본문으로 주고받지 않는다. Convex 가 파일마다 서명한 주소로 Vercel Blob 에서 직접 읽고 쓴다(ADR-0020). 함수는 Blob 과 같은 싱가포르(`sin1`)에서 돈다. 큰 바이트는 Blob 과 오가고 Convex 와는 본문만 오가기 때문이다.
4. **작업자에게는 그 작업의 토큰만 준다.** 작업자를 부르는 action 이 토큰을 만들어 해시만 작업 행에 적고, 원문은 작업자에게만 보낸다. 예약 인자로 넘기면 Convex 가 인자를 보관하므로 그렇게 하지 않는다. `jobQuery` / `jobMutation` / `jobAction` 은 작업 id 와 토큰을 받아 그 작업의 프로젝트만 읽고 쓰게 한다. 올릴 파일이 있으면 `jobAction` 에 종류와 크기를 말하고 파일마다 주소를 받는다. 끝났거나 밀려난 작업에는 예외 대신 "끝남"이라는 답을 주고 아무것도 쓰지 않는다. 작업자 주소는 Convex 와 나눈 비밀 값으로 막는다.
   **작업자는 편집기와 다른 Vercel 프로젝트다.** 편집기 프로젝트에는 Convex 배포 키가 있고, Vercel 의 환경 변수는 빌드뿐 아니라 실행 중에도 읽힌다([Environment variables](https://vercel.com/docs/environment-variables)). 신뢰할 수 없는 EPUB 을 여는 코드가 그 키를 볼 수 있으면 안 된다. 같은 이유로 작업자 프로젝트를 Blob 저장소에 연결하지 않는다.
   **작업자 프로젝트는 개발과 운영으로 나눈다.** 운영은 `epub-worker`, 개발은 `epub-worker-dev` 다. 저마다 제 production 환경에만 `WORKER_SECRET`, `CONVEX_URL`, `EPUBCHECK_SNAPSHOT_ID` 를 두고, 값은 서로 다르다. 작업자는 요청이 말하는 Convex 주소가 `CONVEX_URL` 과 같을 때만 일한다. 한 프로젝트의 Preview 를 개발용으로 쓰지 않는 까닭은 Vercel Authentication 이 Preview 주소를 막아 개발 Convex 가 부를 수 없기 때문이다. 보호를 끄거나 우회 비밀을 하나 더 두는 것보다 프로젝트를 나누는 편이 낫다.
5. **마감 시간은 Convex 가 지킨다.** 작업을 시작할 때 마감 함수를 함께 예약한다. 그때까지 끝나지 않은 작업은 `failed` 가 된다. 예약은 백업에 들어가지 않으므로, 한 시간에 한 번 도는 정리가 마감이 지난 작업을 행에서 찾아 같은 처리를 한다(ADR-0023).
   **작업은 하나만 잡는다.** 작업자는 `pending` 을 다음 상태로 바꾸는 mutation 에 성공해야 일을 시작한다. 호출 응답만 잃어 두 번 불려도 하나만 일한다.
6. **가져오기는 나눠 쓰고 마지막에 한 번에 드러낸다.** 프로젝트를 `importing` 상태로 만들고 챕터를 여러 mutation 으로 쓴다. 마지막 mutation 이 프로젝트를 `active` 로, 가져오기를 `done` 으로 함께 바꾼다. 실패하면 그 프로젝트를 `purging` 으로 바꿔 영구 삭제한다(ADR-0023). 가져오기 행은 프로젝트와의 연결을 끊고 남겨 실패한 이유를 보여준다.
7. **내보내기는 시작할 때 버전 목록을 적는다.** 시작 mutation 이 챕터 순서와 현재 버전 id 를 한 번에 적고, 작업자는 그 버전을 나눠 읽는다. 도중에 저장해도 결과는 시작한 시점의 책이다.
8. **epubcheck 는 따로 격리한다.** 자격 증명 없는 러너라는 ADR-0012 는 그대로다. 버퍼를 요청 본문으로 넘기는 방식은 4.5 MB 제한 때문에 쓸 수 없다. 러너는 Blob 주소도 받지 않는다. 작업자가 파일을 넣어 주고 이슈만 받는다. 러너는 Vercel Sandbox 에서 돈다(ADR-0025).

## 작업자의 배포 (2026-12-27, zk-note `epub-workspace#31`)

- **운영**은 main 에 머지하면 나간다. 하루 배포 한도(Hobby 는 계정 전체 100번)를 아끼려고 다른 브랜치의 배포와 미리보기는 만들지 않는다(`apps/worker/vercel.ts`). 프로젝트 설정에서도 미리보기를 끈다(`previewDeploymentsDisabled`). `apps/worker` 가 없는 옛 브랜치는 이 파일을 읽을 수 없어, 설정이 없으면 배포가 실패로 남는다.
- **작업자와 상관없는 커밋**은 두 겹으로 거른다. 먼저 Vercel 의 「Skip unaffected projects」가 작업자와 그 의존성이 그대로인 커밋을 건너뛴다. 하지만 `docs/` 처럼 워크스페이스 밖의 변경은 모든 프로젝트의 변경으로 본다([Monorepos](https://vercel.com/docs/monorepos#skipping-unaffected-projects)). 그것은 `scripts/skip-deploy.ts` 가 마지막으로 성공한 배포와 견줘 빌드 전에 취소한다. `pnpm-lock.yaml` 은 작업자가 바로 또는 건너서 쓰는 패키지만 견준다. 같은 커밋의 재배포는 환경 변수를 바꾼 것이므로 건너뛰지 않는다. 취소한 배포도 하루 한도에는 센다. 그래서 문서만 바꾼 머지도 한도를 한 번 쓴다.
- **개발**은 git 에 연결하지 않고 필요할 때 명령으로 배포한다. 명령은 README 의 「Worker deploy」에 있다.
- **묶어서 Build Output API 로 배포한다**(`scripts/lib/bundle.ts`). 요청을 받는 파일 하나, SVG 를 정화하는 스레드의 파일 하나, 묶을 수 없는 jsdom 과 css-tree 의 `node_modules` 다(`docs/ARCHITECTURE.md` §11.1). Vercel 의 기본 Node 빌더는 워크스페이스 패키지의 `.ts` 를 `.js` 로 바꾸면서 `package.json` 의 `exports` 는 `.ts` 로 남겨, 배포한 함수가 `@epub/*` 를 찾지 못한다. 묶을 때 `@vercel/blob` 이나 `packages/backend` 의 코드가 들어오면 실패한다. 타입은 묶을 때 사라지므로 가져온다. 그래서 백엔드의 함수 이름, 인자, 답이 바뀌면 작업자의 타입 검사가 실패한다.
- **메모리는 2 GB 다.** Hobby 는 고를 수 없고 늘 2 GB 다.

실제 배포에서 본 것: 리전 `sin1`, Node 24.24.0, 메모리 2 279 MB. 답은 서울에서 0.13~0.43초에 왔다. 202 로 답한 뒤 20초짜리 처리가 끝까지 돌았다. 같은 인스턴스에서 다른 작업이 예외를 던져도 그 처리는 이어졌다. 기다리지 않은 Promise 가 거절되면 Vercel 이 돌던 일을 마치게 한 뒤 그 인스턴스를 끝낸다. 이때 **Vercel 이 오류 메시지를 그대로 로그에 적는다.** 처리기는 Promise 를 만든 자리에서 바로 기다리고, 여럿을 함께 돌릴 때는 `Promise.all` 로 묶는다. 린트의 `noFloatingPromises` 는 변수에 담아 두고 나중에 기다리는 Promise 를 잡지 못한다.

## 실제 배포에서 확인한 것 (2026-12-28, zk-note `epub-workspace#42`)

개발 Convex, 개발용 저장소, `epub-worker-dev` 로 확인했다. 「따로」라고 적지 않은 것은 `apps/worker/scripts/verify-jobs.ts` 로 다시 볼 수 있다. 시간과 메모리는 `docs/ARCHITECTURE.md` §7.2, §10.2 에 있다.

| 확인한 것 | 결과 |
|---|---|
| 픽스처 14권과 실물 4권의 왕복 | 모두 가져오고, 내보내고, 내보낸 EPUB 을 다시 읽고 다시 가져와도 원본과 같다. 내보낸 EPUB 은 Sandbox 와 개발자 컴퓨터의 epubcheck 에서 이슈가 0개다. 가져오기 2.3~11.5초, 내보내기 12.3~20.5초 |
| 거절 | 80 MB 를 넘는 파일, DRM, DOCTYPE, 세로쓰기, ZIP 폭탄이 정한 코드로 끝나고 프로젝트가 보이지 않는다. 파일은 지울 것으로 남는다 |
| 악성 SVG | 두 책의 SVG 9개가 저장되고 스크립트와 바깥 주소가 남지 않는다 |
| 같은 파일을 함께 두 번 가져오기 | 하나는 `done`, 하나는 `duplicate` 이고 프로젝트는 하나다 |
| 내보내는 중에 고치고 다시 내보내기 | 앞의 것은 `superseded`, 뒤의 것은 `done` 이고 내보낸 EPUB 은 하나다. 고치지 않고 두 번 누르면 같은 작업이다 |
| 작업자를 부른 것을 잃음 | 75.5초 뒤 다시 불러 끝난다 |
| 작업자가 도중에 죽음 | 가져오기와 내보내기 모두 15분 마감에 `deadline-exceeded` 로 끝나고 만들다 만 프로젝트는 보이지 않는다. 정리를 부르니 파일 4개(이미지 둘, 가져온 원본, 내보낸 EPUB)와 프로젝트가 행과 저장소에서 모두 없어졌다. 정리는 원래 올리기 주소가 죽고 1시간 뒤에 파일을, 하루에 한 번 프로젝트를 지우는데 행의 시각을 앞당겨 바로 불렀다 |
| 서명 주소의 ETag | 내려받을 때의 ETag 가 `head` 의 것과 같다. `source-changed` 가 잘못 나지 않는다 |
| 작업자의 리전 | 배포 정보와 응답 헤더 모두 `sin1` 이다. 로그의 `region` 에는 요청이 들어온 곳인 `syd1` 이 찍힌다. 따로 봤다 |

## 근거

- 상태가 한 곳에 있으면 작업자가 죽어도 화면과 데이터가 어긋나지 않는다.
- Convex 의 action 은 많아야 한 번 실행되고 자동으로 다시 돌지 않는다([Scheduled functions](https://docs.convex.dev/scheduling/scheduled-functions)). 마감 함수는 mutation 이라 정확히 한 번 실행된다.
- 악성 EPUB 을 여는 코드가 뚫려도 손에 쥔 것은 작업 하나의 토큰과 그 작업의 파일 주소다. 작업자 프로젝트의 Sandbox 를 여는 권한이 여기에 더해진다(ADR-0025).
- 1 000화 책은 본문이 약 25 MB 라 한 트랜잭션(16 MiB)에 들어가지 않는다. 6번과 7번이 필요한 이유다.

## 고려한 대안

| 대안 | 버린 이유 |
|---|---|
| 파싱·빌드도 Convex Node action | 메모리 여유가 없고 epubcheck 때문에 Vercel 은 어차피 필요하다. 실행하는 곳이 둘로 갈린다 |
| Vercel Queues | 베타다. 상태와 마감을 이미 Convex 가 가지므로 큐가 더해 주는 것이 적다 |
| 작업자에게 Convex 배포 키를 줌 | 모든 작가의 원고를 읽을 수 있는 키를 신뢰할 수 없는 입력 옆에 두게 된다 |
| 작업자를 Blob 저장소에 연결 | 모든 작가의 파일을 읽고 지울 수 있게 된다. 서명 주소를 받는 왕복은 줄지만 위와 같은 이유로 버렸다 |

## 받아들이는 대가

- 이미지가 많은 책은 파일마다 주소를 받아야 한다. 한 번에 50개씩 받는다. 등록할 때 파일마다 앞 1 MB 를 읽으므로 편집기의 상한과 같게 했다.
- 배포 대상이 는다. Convex, 편집기, 작업자 둘(개발과 운영)이다. 버전이 잠시 어긋날 수 있으므로 `jobMutation` 의 인자는 넓히고 나서 좁힌다.
- 쓰기 처리량에도 한도가 있다(Free·Starter·S16 은 4 MiB). 문서에 시간 단위는 없지만 2026-12-27 로컬 백엔드의 오류는 1초에 4 MiB 라고 답했다. 개발 배포에서도 2026-12-28 에 걸렸다(`docs/ARCHITECTURE.md` §14 D25). 그래서 챕터를 약 2 MB 씩 나눠 쓰고, 걸리면 작업자가 쉬었다가 다시 부른다(`docs/ARCHITECTURE.md` §7.2).
- 처리 시간은 300초(Hobby) 또는 800초(Pro)를 넘을 수 없다. 넘으면 실패로 끝난다.
- 작은 파일도 상태 확인을 한 번 더 거친다.

## 이 결정을 뒤집어야 할 신호

- 실제 가져오기나 내보내기가 800초나 메모리 상한에 걸리는 경우. Vercel Workflow 나 Sandbox 로 옮긴다.
