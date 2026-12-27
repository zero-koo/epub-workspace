/** 바꿔 끼우는 `blobStore.ts` 의 함수, 인자, 결과가 배포하는 것과 다르면 타입 검사가 여기서 막는다. */

import type * as real from "@epub/backend/convex/blobStore.js";
import type { ApiFromModules } from "convex/server";
import type * as fake from "./functions/blobStore.js";

/**
 * 함수 참조로 바꿔 견준다. 선언한 함수의 타입(`RegisteredAction`)에는 인자와 결과가 드러나지 않아, 모듈끼리 견주면 이름이
 * 빠진 것만 걸린다.
 */
type Modules = ApiFromModules<{ fake: typeof fake; real: typeof real }>;

type Fits<Wanted, Given extends Wanted> = Given;

/** 어느 쪽이 좁아도 걸리게 양쪽으로 본다. */
export type SameShape = [
  Fits<Modules["real"], Modules["fake"]>,
  Fits<Modules["fake"], Modules["real"]>,
];
