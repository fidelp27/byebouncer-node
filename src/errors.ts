/**
 * Base error thrown by the ByeBouncer SDK on non-2xx responses.
 * Access `code` for the stable machine-readable error code from the API,
 * `status` for the HTTP status, and `detail` for a human-readable message.
 */
export class ByeBouncerError extends Error {
  readonly code: string;
  readonly status: number;
  readonly detail?: string;
  readonly response?: unknown;

  constructor(params: { code: string; status: number; detail?: string; response?: unknown }) {
    super(params.detail || params.code);
    this.name = "ByeBouncerError";
    this.code = params.code;
    this.status = params.status;
    this.detail = params.detail;
    this.response = params.response;
  }
}

/** Convenience: thrown on 401. */
export class UnauthorizedError extends ByeBouncerError {
  constructor(params: { detail?: string; response?: unknown }) {
    super({ code: "invalid_api_key", status: 401, detail: params.detail, response: params.response });
    this.name = "UnauthorizedError";
  }
}

/** Convenience: thrown on 402 (insufficient credits). */
export class InsufficientCreditsError extends ByeBouncerError {
  readonly creditsRemaining?: number;
  constructor(params: { detail?: string; response?: unknown; creditsRemaining?: number }) {
    super({ code: "insufficient_credits", status: 402, detail: params.detail, response: params.response });
    this.name = "InsufficientCreditsError";
    this.creditsRemaining = params.creditsRemaining;
  }
}

/** Convenience: thrown on 429. */
export class RateLimitError extends ByeBouncerError {
  readonly retryAfterSeconds?: number;
  constructor(params: { detail?: string; response?: unknown; retryAfterSeconds?: number }) {
    super({ code: "rate_limited", status: 429, detail: params.detail, response: params.response });
    this.name = "RateLimitError";
    this.retryAfterSeconds = params.retryAfterSeconds;
  }
}
