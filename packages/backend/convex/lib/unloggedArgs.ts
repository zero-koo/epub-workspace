import {
  asObjectValidator,
  ConvexError,
  type GenericValidator,
  type PropertyValidators,
  v,
} from "convex/values";
import { validate } from "convex-helpers/validators";
import type { DatabaseReader } from "../_generated/server.js";

interface Definition {
  args?: PropertyValidators | GenericValidator;
  // biome-ignore lint/suspicious/noExplicitAny: 빌더마다 다른 ctx 와 인자를 그대로 넘긴다
  handler: (ctx: any, args: any) => unknown;
}

/**
 * 인자를 Convex 대신 검사하는 빌더. Convex 의 검사는 어긋난 인자를 통째로 로그와 오류에 적어 원고, 책 제목, 토큰이
 * 남는다. 부르는 쪽과 Convex 의 배포가 잠시 어긋나면 실제로 일어난다.
 *
 * 받는 값은 Convex 의 검사와 같다. action 에는 `db` 가 없어 id 가 글자인지만 본다. 다른 테이블의 id 는 action 이
 * 부르는 단계에서 걸린다.
 *
 * Convex 에는 `v.any()` 로 보이므로 선언한 검사기는 `declaredArgs` 에 남긴다. 테스트가 읽는다.
 */
export function unloggedArgs<Builder>(builder: Builder, code = "invalid-arguments"): Builder {
  const build = builder as (definition: object) => object;
  const buildChecked = ({ args, handler, ...rest }: Definition) => {
    if (args === undefined) {
      throw new Error("인자의 검사기를 선언하지 않은 함수");
    }
    const declaredArgs = asObjectValidator(args);
    const registered = build({
      ...rest,
      args: v.any(),
      handler: (ctx: { db?: DatabaseReader }, given: unknown) => {
        if (!validate(declaredArgs, given, ctx.db && { db: ctx.db })) {
          throw new ConvexError({ code });
        }
        return handler(ctx, given);
      },
    });
    return Object.assign(registered, { declaredArgs });
  };
  return buildChecked as Builder;
}
