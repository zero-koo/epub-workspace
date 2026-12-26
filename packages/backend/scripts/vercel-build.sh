#!/bin/sh
# Vercel 의 빌드 명령(vercel.ts). Production 에서만 Convex 함수를 운영에 배포한다. 키의 값은 출력하지 않는다.
set -eu
cd "$(dirname "$0")/.."

case "${VERCEL_ENV:-}" in
  production)
    # 개발용 키나 미리보기용 키로도 `convex deploy` 는 성공한다. 그러면 운영은 옛 함수로 남는다.
    case "${CONVEX_DEPLOY_KEY:-}" in
      prod:*) ;;
      "")
        echo "CONVEX_DEPLOY_KEY 가 없어 운영에 배포할 수 없습니다. Vercel 의 Production 환경 변수에 Convex 운영 배포 키를 넣으세요." >&2
        exit 1
        ;;
      *)
        echo "CONVEX_DEPLOY_KEY 가 운영 배포 키가 아닙니다. 운영 배포 키는 prod: 로 시작합니다." >&2
        exit 1
        ;;
    esac
    # 앱 빌드가 실패하면 함수도 배포하지 않는다.
    pnpm exec convex deploy --cmd "pnpm -w run build"
    ;;
  preview | development)
    echo "Convex 에 배포하지 않습니다. VERCEL_ENV 가 production 이 아니라 $VERCEL_ENV 입니다."
    pnpm -w run build
    ;;
  *)
    # 건너뛰면 시스템 환경 변수를 꺼 둔 프로젝트의 Production 이 배포 없이 성공한다.
    echo "VERCEL_ENV 가 없거나 모르는 값이라 운영 빌드인지 알 수 없습니다. Vercel 에서는 시스템 환경 변수 노출을 켜고, 로컬에서는 VERCEL_ENV=preview 를 붙이세요." >&2
    exit 1
    ;;
esac

# Vercel 은 출력 폴더가 없거나 비어 있으면 빌드를 실패시킨다. 편집기 앱이 생기면(Phase 4) 하는 일이 없으니 지운다.
if [ ! -f ../../apps/editor/package.json ]; then
  mkdir -p ../../apps/editor/.output
  printf 'User-agent: *\nDisallow: /\n' > ../../apps/editor/.output/robots.txt
fi
