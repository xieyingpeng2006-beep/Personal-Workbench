import { RequestScope, RequestCancelled } from "../requests";
import { musicError } from "./errors";
import type { RequestContext } from "./types";
export const musicContext = (scope: RequestScope, operationId: string): RequestContext =>
  ({ scope, operationId, signal: scope.signal });
export function assertCurrent(ctx: RequestContext) {
  if (ctx.signal.aborted || !ctx.scope.isCurrent(ctx.operationId)) throw new RequestCancelled();
}
export function musicInvoke<T>(ctx: RequestContext, command: string, args: Record<string, unknown>): Promise<T> {
  assertCurrent(ctx);
  return ctx.scope.invoke<T>(ctx.operationId, command, args).catch(error => {
    assertCurrent(ctx); throw musicError(error);
  });
}
