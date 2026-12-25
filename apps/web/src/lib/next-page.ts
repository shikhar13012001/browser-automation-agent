// After signing in, only to a page of this dashboard: "//elsewhere.example" would leave it.
export function safeNext(next: string | null | undefined): string {
  return next && /^\/(?![/\\])/.test(next) && !/[\u0000-\u001f]/.test(next) ? next : "/";
}
