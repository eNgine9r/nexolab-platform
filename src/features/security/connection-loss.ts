/**
 * #2505: failures of the access check that say nothing about the operator's access — no answer, a
 * timeout or a server fault. They get «Немає зв’язку» with an automatic retry, never a sign-in form,
 * and they never erase what the browser holds.
 */
export function isConnectionLoss(code: string | null, httpStatus: number | null = null): boolean {
  if (
    code === "SESSION_REQUEST_TIMEOUT" ||
    code === "SESSION_API_UNREACHABLE_OR_ORIGIN_BLOCKED" ||
    code === "SESSION_RESTORE_UNAVAILABLE"
  ) {
    return true;
  }
  return code === "SESSION_API_ERROR" && (httpStatus === null || httpStatus >= 500 || httpStatus === 429);
}
