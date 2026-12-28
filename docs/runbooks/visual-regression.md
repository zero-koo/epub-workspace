# 기준 그림 다시 찍기

부품의 모양이 기준 그림과 같은지 `apps/editor/e2e/parts.spec.ts` 가 견준다. 모양을 일부러 바꿨으면 기준 그림을 다시 찍어 같은 PR 에 넣는다.

| 그림 | 보는 것 |
|---|---|
| `apps/editor/e2e/parts.spec.ts-snapshots/parts-light-chromium-linux.png` | 밝은 화면의 부품 모음(`/dev/parts`) |
| `apps/editor/e2e/parts.spec.ts-snapshots/parts-dark-chromium-linux.png` | 어두운 화면의 부품 모음 |

글자의 모양은 운영체제마다 다르다. 그래서 CI 의 「브라우저」 job 과 같은 컨테이너(`mcr.microsoft.com/playwright:v1.66.1-noble`, `linux/amd64`)의 chromium 에서만 찍고 견준다. macOS 에서 테스트를 돌리면 이 둘은 건너뛴다.

## 찍기

Docker 가 켜져 있어야 한다. 새 파일은 `git add` 하지 않아도 된다. 레포의 맨 위에서 돌린다.

```sh
git ls-files -co --exclude-standard | COPYFILE_DISABLE=1 tar --no-xattrs -cf - -T - |
  docker run --rm -i --platform linux/amd64 --ipc=host -w /work \
    mcr.microsoft.com/playwright:v1.66.1-noble bash -c '
      set -e
      tar -xf -
      npm install -g pnpm@10.33.4 >&2
      pnpm install --frozen-lockfile >&2
      pnpm --filter @epub/editor test:browser parts --project=chromium -g "기준 그림" --retries=2 --update-snapshots >&2
      tar -cf - apps/editor/e2e/*-snapshots' |
  tar -xf -
```

- 작업 폴더를 붙이지 않고 복사한다. macOS 에서 설치한 `node_modules` 는 리눅스에서 돌지 않고, 컨테이너가 덮어쓰면 이쪽이 망가진다.
- Apple 칩에서는 amd64 를 흉내 내어 몇 분이 걸린다. 첫 화면이 늦어 한 번 실패할 수 있어 `--retries=2` 를 준다.
- colima 는 `colima start --vm-type vz --vz-rosetta --memory 8` 로 켠다.

## 확인하기

1. `git diff --stat` 에 바꾸려던 그림만 있는지 본다.
2. 그림을 열어 바꾸려던 것만 바뀌었는지 눈으로 본다. PR 에서도 앞뒤 그림이 나란히 보인다.

## CI 에서만 다를 때

「브라우저」 job 은 셋으로 나뉘어 돈다. 실패하면 그 조각의 `브라우저 테스트의 기록 1`~`3` 에 `*-expected.png`, `*-actual.png`, `*-diff.png` 가 남는다. 바꾸려던 것이 아니면 기준 그림을 고치지 않고 원인을 찾는다. 허용하는 차이(`maxDiffPixels`)를 늘려 통과시키지 않는다.

Playwright 의 버전을 올리면 `.github/workflows/ci.yml` 의 컨테이너와 위 명령의 버전을 함께 올리고 두 장을 다시 찍는다.
