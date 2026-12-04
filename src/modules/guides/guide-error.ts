export type GuideErrorCode = "UNAUTHENTICATED" | "FORBIDDEN" | "NOT_FOUND" | "VALIDATION_ERROR" | "CONFLICT" | "PROVIDER_UNAVAILABLE";

export class GuideError extends Error {
  readonly code: GuideErrorCode;
  constructor(code: GuideErrorCode) { super(code); this.code = code; }
}
