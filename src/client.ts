import type { IPCheck, ValidationInput, ValidationResult } from "./types.js";
import {
  ByeBouncerError,
  InsufficientCreditsError,
  RateLimitError,
  UnauthorizedError,
} from "./errors.js";
import type {
  BulkJob,
  BulkJobStatus,
  CreateBulkOptions,
  CreateBulkResponse,
  CreateIPBulkOptions,
  CreatePhoneBulkOptions,
  CreditsInfo,
  CheckoutResponse,
  DownloadResponse,
  IPVerifyResult,
  PhoneVerifyResult,
  VerifyPhoneOptions,
  PhoneBlacklistOptions,
  PhoneBlacklistResult,
  SetWebhookOptions,
  SetWebhookResponse,
  VerifyResult,
  WaitForCompletionOptions,
} from "./types.js";

const DEFAULT_BASE_URL = "https://api.byebouncer.com";
const DEFAULT_TIMEOUT_MS = 30_000;
const TERMINAL_STATUSES = new Set<BulkJobStatus>([
  "completed",
  "failed",
  "cancelled",
  "expired",
]);

export interface ByeBouncerOptions {
  /** Live API key, starts with `bb_live_`. */
  apiKey: string;
  /** Override base URL (default: https://api.byebouncer.com). */
  baseUrl?: string;
  /** Per-request timeout in ms. Default 30s. */
  timeoutMs?: number;
  /** Custom fetch implementation. Default: global `fetch`. */
  fetch?: typeof fetch;
}

export class ByeBouncer {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: ByeBouncerOptions) {
    if (!options.apiKey) {
      throw new Error("ByeBouncer: apiKey is required");
    }
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, "");
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    if (!this.fetchImpl) {
      throw new Error(
        "ByeBouncer: no fetch implementation available. Provide options.fetch (Node <18)."
      );
    }
  }

  /** Score-free multi-field validation. Each field is optional; at least one is required. */
  async validate(input: ValidationInput): Promise<ValidationResult> {
    if (![input.email, input.phone, input.ip].some(value => value?.trim())) throw new Error("Provide at least one field to validate");
    return this.requestValidation("/api/v1/lead/verify", input);
  }
  async validateEmail(email: string): Promise<ValidationResult> {
    return this.requestValidation("/api/v1/verify-email", {email});
  }
  async validatePhone(phone: string, options: {default_country?: string; live?: boolean} = {}): Promise<ValidationResult> {
    return this.requestValidation("/api/v1/verify-phone", {phone,...options});
  }
  /** Local numbering-plan validation only. 1 credit for a billable result. */
  async validatePhoneLocal(phone: string, options: {default_country?: string} = {}): Promise<ValidationResult> {
    return this.requestValidation("/api/v1/verify-phone/local", {phone, ...options});
  }
  /** Carrier data, including local format. 3 credits total for a billable result. */
  async lookupPhoneCarrier(phone: string, options: {default_country?: string} = {}): Promise<ValidationResult> {
    return this.requestValidation("/api/v1/verify-phone/carrier", {phone, ...options});
  }
  /** Mobile network observation only. 6 credits for a billable answer. */
  async lookupPhoneNetwork(phone: string, options: {default_country?: string} = {}): Promise<ValidationResult> {
    return this.requestValidation("/api/v1/verify-phone/live", {phone, ...options});
  }
  async lookupIP(ip: string, options: {checks?: IPCheck[]} = {}): Promise<ValidationResult> {
    return this.requestValidation("/api/v1/verify-ip", {ip, ...(options.checks !== undefined ? {ip_checks: options.checks} : {})});
  }

  private async requestValidation(path: string, body: unknown): Promise<ValidationResult> {
    const result = await this.request<ValidationResult>("POST", `${path}?result_format=validation-v1`, {body});
    if (result?.result_format !== "validation-v1" || !result.results) {
      throw new ByeBouncerError({code:"unexpected_result_format",status:200,detail:"The server did not return validation-v1"});
    }
    return result;
  }

  /** Verify a single email. Consumes 1 credit, including cached answers. */
  async verify(email: string): Promise<VerifyResult> {
    return this.request<VerifyResult>("POST", "/api/v1/verify", { body: { email } });
  }

  /**
   * Verify a single IP address. Consumes 1 credit for public IPs; non-routable
   * IPs (status "invalid_scope") are not charged.
   */
  async verifyIP(ip: string): Promise<IPVerifyResult> {
    return this.request<IPVerifyResult>("POST", "/api/v1/verify-ip", { body: { ip } });
  }

  /** Validate numbering-plan format. A valid result does not prove line activity. */
  async verifyPhone(
    phone: string,
    defaultCountryOrOptions?: string | VerifyPhoneOptions
  ): Promise<PhoneVerifyResult> {
    const options: VerifyPhoneOptions =
      typeof defaultCountryOrOptions === "string"
        ? { default_country: defaultCountryOrOptions }
        : (defaultCountryOrOptions ?? {});
    return this.request<PhoneVerifyResult>("POST", "/api/v1/verify-phone", {
      body: { phone, ...options },
    });
  }

  async addPhoneBlacklist(options: PhoneBlacklistOptions): Promise<PhoneBlacklistResult> {
    return this.request<PhoneBlacklistResult>("POST", "/api/v1/phone/blacklist", {
      body: options,
    });
  }

  async removePhoneBlacklist(
    phone: string,
    defaultCountry?: string
  ): Promise<PhoneBlacklistResult> {
    return this.request<PhoneBlacklistResult>("DELETE", "/api/v1/phone/blacklist", {
      body: { phone, ...(defaultCountry ? { default_country: defaultCountry } : {}) },
    });
  }

  /**
   * @deprecated Removed from the ByeBouncer API on 2026-10-03. Bulk is now
   * offered for email only. Calling this method throws instead of hitting the
   * server (the route is unregistered and would return 404). The handler and
   * worker remain in the project repo in case bulk IP is re-enabled; this
   * client stub will be removed in the next major release.
   */
  async bulkIP(_options: CreateIPBulkOptions, _idempotencyKey?: string): Promise<CreateBulkResponse> {
    throw new Error(
      "ByeBouncer: bulkIP was retired on 2026-10-03. Bulk is email-only; use .bulk(). " +
        "See CHANGELOG.md 'Archivado'."
    );
  }

  /**
   * @deprecated Removed from the ByeBouncer API on 2026-10-03. Bulk is now
   * offered for email only. Calling this method throws instead of hitting the
   * server. See `bulkIP` above.
   */
  async bulkPhone(
    _options: CreatePhoneBulkOptions,
    _idempotencyKey?: string
  ): Promise<CreateBulkResponse> {
    throw new Error(
      "ByeBouncer: bulkPhone was retired on 2026-10-03. Bulk is email-only; use .bulk(). " +
        "See CHANGELOG.md 'Archivado'."
    );
  }

  /** Fresh credit balance for the authenticated key. */
  async credits(): Promise<CreditsInfo> {
    return this.request<CreditsInfo>("GET", "/api/v1/credits");
  }

  /** Create a hosted credit checkout. Live keys only; pack is an internal catalog code (for example M25). */
  async createCheckout(pack: string): Promise<CheckoutResponse> {
    if (!pack.trim()) throw new Error("ByeBouncer: pack is required");
    return this.request<CheckoutResponse>("POST", "/api/v1/credits/checkout", { body: { pack } });
  }

  /** Enqueue a bulk verification job. */
  async bulk(options: CreateBulkOptions, idempotencyKey?: string): Promise<CreateBulkResponse> {
    const { result_format, ...body } = options;
    return this.request<CreateBulkResponse>("POST", result_format ? `/api/v1/bulk?result_format=${encodeURIComponent(result_format)}` : "/api/v1/bulk", {
      body,
      headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
    });
  }

  /** Fetch job status and counters. */
  async bulkStatus(id: string): Promise<BulkJob> {
    const res = await this.request<{ job: BulkJob }>("GET", `/api/v1/bulk/${encodeURIComponent(id)}`);
    return res.job;
  }

  /** Cancel a pending or processing job. Refunds unprocessed credits. */
  async bulkCancel(id: string): Promise<BulkJob> {
    const res = await this.request<{ job: BulkJob }>(
      "DELETE",
      `/api/v1/bulk/${encodeURIComponent(id)}`
    );
    return res.job;
  }

  /** Get a signed URL to download the result CSV (valid 15 minutes). */
  async bulkDownloadUrl(id: string): Promise<DownloadResponse> {
    return this.request<DownloadResponse>(
      "GET",
      `/api/v1/bulk/${encodeURIComponent(id)}/download`
    );
  }

  /** Attach or rotate the completion webhook for a job. Secret is returned once. */
  async bulkSetWebhook(id: string, options: SetWebhookOptions): Promise<SetWebhookResponse> {
    return this.request<SetWebhookResponse>(
      "POST",
      `/api/v1/bulk/${encodeURIComponent(id)}/webhook`,
      { body: options }
    );
  }

  /**
   * Poll `bulkStatus` until the job reaches a terminal state. Convenience helper —
   * for long jobs prefer a webhook.
   */
  async bulkWaitForCompletion(
    id: string,
    options: WaitForCompletionOptions = {}
  ): Promise<BulkJob> {
    const interval = options.intervalMs ?? 3000;
    const deadline = options.timeoutMs ? Date.now() + options.timeoutMs : Infinity;
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const job = await this.bulkStatus(id);
      options.onProgress?.(job);
      if (TERMINAL_STATUSES.has(job.status)) return job;
      if (Date.now() + interval > deadline) {
        throw new Error(`ByeBouncer: bulkWaitForCompletion timed out after ${options.timeoutMs}ms`);
      }
      await new Promise((resolve) => setTimeout(resolve, interval));
    }
  }

  /**
   * Full convenience helper: create a bulk job, wait until it completes, and
   * return the downloaded CSV as a UTF-8 string. Not recommended for jobs
   * that take a long time — use webhooks instead. Maximum 5,000 unique emails.
   */
  async bulkAndWait(
    input: CreateBulkOptions,
    options: WaitForCompletionOptions = {}
  ): Promise<{ job: BulkJob; csv: string }> {
    const created = await this.bulk(input);
    const job = await this.bulkWaitForCompletion(created.job.id, options);
    if (job.status !== "completed" || !job.result_available) {
      throw new ByeBouncerError({
        code: "bulk_not_completed",
        status: 0,
        detail: `Job finished with status=${job.status}`,
      });
    }
    const download = await this.bulkDownloadUrl(job.id);
    const csv = await this.fetchAndRead(download.url, {}, async (res) => {
      if (!res.ok) {
        throw new ByeBouncerError({ code: "csv_download_failed", status: res.status });
      }
      return res.text();
    });
    return { job, csv };
  }

  // ─── Internal ─────────────────────────────────────────────────

  private async fetchAndRead<T>(
    url: string,
    init: RequestInit,
    read: (res: Response) => Promise<T>
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(url, { ...init, signal: controller.signal });
      return await read(res);
    } finally {
      clearTimeout(timer);
    }
  }

  private async request<T>(
    method: string,
    path: string,
    options: { body?: unknown; noAuth?: boolean; headers?: Record<string, string> } = {}
  ): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": "byebouncer-node/0.4.1",
    };
    if (!options.noAuth) headers.Authorization = `Bearer ${this.apiKey}`;
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    Object.assign(headers, options.headers);

    return this.fetchAndRead(
      url,
      {
        method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      },
      async (res) => {
        let body: unknown = undefined;
        const contentType = res.headers.get("content-type") || "";
        if (contentType.includes("application/json")) {
          try {
            body = await res.json();
          } catch (error) {
            // Keep transport failures (including aborts) visible to the caller.
            if (!(error instanceof SyntaxError)) throw error;
          }
        }

        if (!res.ok) {
          const payload = (body ?? {}) as { error?: string; detail?: string; credits_remaining?: number };
          const code = payload.error ?? `http_${res.status}`;
          const detail = payload.detail;
          if (res.status === 401) throw new UnauthorizedError({ detail, response: body });
          if (res.status === 402) {
            throw new InsufficientCreditsError({
              detail,
              response: body,
              creditsRemaining: payload.credits_remaining,
            });
          }
          if (res.status === 429) {
            const ra = res.headers.get("retry-after");
            throw new RateLimitError({
              detail,
              response: body,
              retryAfterSeconds: ra ? Number(ra) : undefined,
            });
          }
          throw new ByeBouncerError({ code, status: res.status, detail, response: body });
        }

        if (body === undefined) {
          throw new ByeBouncerError({
            code: "invalid_response",
            status: res.status,
            detail: "Expected a JSON response from the ByeBouncer API",
          });
        }
        return body as T;
      }
    );
  }
}
