import { config } from "./vercel.js";

interface Origins {
  editor: string;
  /** 이미지를 주는 저장소. */
  assets: string;
}

const ANCESTORS = /(?<=frame-ancestors )[^;]+/u;
const IMAGES = /(?<=img-src )[^;]+/u;

/** 운영과 같은 헤더에서 두 출처만 바꾼다. 로컬 서버와 테스트가 쓴다. */
export function localHeaders({ editor, assets }: Origins): Record<string, string> {
  const headers = config.headers?.flatMap((rule) => ("headers" in rule ? rule.headers : [])) ?? [];
  return Object.fromEntries(
    headers.map(({ key, value }) => [
      key,
      value?.replace(ANCESTORS, editor).replace(IMAGES, assets) ?? "",
    ]),
  );
}
