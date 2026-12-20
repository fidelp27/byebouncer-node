// Types mirror the OpenAPI spec in docs/api/openapi.yaml.

export type VerifyStatus = "deliverable" | "undeliverable" | "risky" | "unknown";
export type VerifyAction = "allow" | "review" | "block";
export type DomainType = "business" | "free" | "disposable" | "education" | "unknown";

export interface DomainInfo {
  name: string;
  type: DomainType;
  disposable: boolean;
  free_provider: boolean;
  has_mx: boolean;
}

export interface VerifyResult {
  email: string;
  status: VerifyStatus;
  action: VerifyAction;
  flagged: boolean;
  signals: string[];
  domain: DomainInfo;
  suggestion?: string | null;
  cached: boolean;
  response_time_ms: number;
  verified_at: string;
  credits_remaining: number;
}

export interface CreditsInfo {
  api_key_id: string;
  key_prefix: string;
  credits: number;
  wallet_balance?: number;
  auto_topup: boolean;
}

export interface CheckoutResponse {
  checkout_id?: string;
  transaction_id: string;
  checkout_url: string;
}

// ─── IP Validator ────────────────────────────────────────────
export type IPStatus = "ok" | "invalid_scope";
export type IPRisk = "low" | "medium" | "high" | "critical";
export type IPScope =
  | "public"
  | "private"
  | "cgnat"
  | "loopback"
  | "link_local"
  | "multicast"
  | "unspecified"
  | "broadcast"
  | "documentation"
  | "benchmarking"
  | "reserved";

export interface IPSignal {
  id: string;
  weight: number;
  detail: string;
}

export interface IPVerifyResult {
  ip: string;
  version: number;
  status: IPStatus;
  score: number;
  risk: IPRisk;
  classification: {
    scope: IPScope;
    is_bogon: boolean;
    is_cgnat: boolean;
  };
  network: {
    asn?: number;
    asn_org?: string;
    country?: string;
    country_source?: "geolite2" | "iptoasn";
    reverse_dns?: string;
    fcrdns_valid: boolean;
  };
  reputation: {
    listed: boolean;
    listed_on: string[];
    dnsbl?: {
      provider: string; zone: string; state: "listed" | "clear" | "unavailable";
      codes?: string[]; categories?: string[]; affects_score?: boolean;
    }[];
    tor_exit: boolean;
  };
  signals: IPSignal[];
  checked_at: string;
  /** Current balance; invalid-scope requests leave it unchanged. */
  credits_remaining: number;
}

// ─── Phone Validator L1 ────────────────────────────────────
export type PhoneStatus = "valid" | "invalid" | "possible" | "unknown";
export type PhoneLineType =
  | "mobile"
  | "fixed_line"
  | "fixed_line_or_mobile"
  | "voip"
  | "toll_free"
  | "premium_rate"
  | "shared_cost"
  | "personal_number"
  | "pager"
  | "uan"
  | "voicemail"
  | "unknown";

export interface VerifyPhoneOptions {
  default_country?: string;
  expected_country?: string;
  ip_country?: string;
  ip?: string;
}

export interface PhoneBlacklistOptions {
  phone: string;
  default_country?: string;
  reason?: string;
}

export interface PhoneBlacklistResult {
  phone_hash: string;
  blacklisted: boolean;
  removed?: boolean;
}

export interface PhoneProviderPayload {
  http_status: number;
  content_type?: string;
  complete: boolean;
  received_at: string;
  body?: unknown;
  body_text?: string;
}

export interface PhoneVerifyResult {
  provider_data?: Partial<Record<"carrier" | "hlr", PhoneProviderPayload>>;
  phone_hash?: string;
  normalized_e164?: string;
  is_valid: boolean;
  status: PhoneStatus;
  country?: string;
  country_calling_code?: number;
  line_type: PhoneLineType;
  carrier?: string;
  signals: string[];
  level: "l1" | "l2" | "l2-cached";
  cached: boolean;
  credits_remaining: number;
  response_time_ms: number;
  verified_at: string;
  phone?: string;
  normalized?: string;
  national_format?: string;
  mcc?: string;
  mnc?: string;
  score?: number;
  verdict?: "high" | "medium" | "low" | "no" | "unknown";
  whatsapp?: "likely" | "possible" | "unlikely" | "unknown";
  reasons?: string[];
  flags?: string[];
  provider_used?: "carrier";
  duration_ms?: number;
  checked_at?: string;
}

export interface CreateIPBulkOptions {
  ips: string[];
  filename?: string;
  webhook_url?: string;
  webhook_secret?: string;
}

export interface CreatePhoneBulkOptions {
  phones: string[];
  /** ISO-3166-1 alpha-2. Applies to numbers without a leading '+'. Rows with '+' override it. */
  default_country?: string;
  filename?: string;
  webhook_url?: string;
  webhook_secret?: string;
}

export type BulkJobStatus =
  | "pending"
  | "processing"
  | "completed"
  | "failed"
  | "cancelled"
  | "expired";

export interface BulkJob {
  result_format?: "validation-v1";
  id: string;
  source: "api" | "dashboard";
  job_type: "email" | "ip" | "phone";
  status: BulkJobStatus;
  filename?: string | null;
  total_emails: number;
  processed: number;
  valid: number;
  invalid: number;
  unknown: number;
  /** Risky email results, counted separately from unknown on current servers. */
  risky?: number;
  /** Rows excluded from billing because the local SMTP quota prevented verification. */
  unbilled?: number;
  credits_debited: number;
  credits_refunded: number;
  webhook_url?: string | null;
  error_message?: string | null;
  result_available: boolean;
  created_at: string;
  started_at?: string | null;
  completed_at?: string | null;
  expires_at: string;
  estimated_seconds_remaining?: number;
  estimated_finish_from?: string;
  estimated_finish_to?: string;
  progress_updated_at?: string;
}

export interface CreateBulkOptions {
  result_format?: "validation-v1";
  emails: string[];
  filename?: string;
  webhook_url?: string;
  webhook_secret?: string;
}

export interface CreateBulkResponse {
  job: BulkJob;
  estimated_seconds: number;
  /** HMAC secret used by the job. Present when webhook_url was supplied; store it immediately. */
  webhook_secret?: string;
}

export interface DownloadResponse {
  url: string;
  expires_in_seconds: number;
}

export interface SetWebhookOptions {
  webhook_url: string;
  webhook_secret?: string;
}

export interface SetWebhookResponse {
  job_id: string;
  webhook_url: string;
  webhook_secret: string;
}

export interface WaitForCompletionOptions {
  /** Polling interval in ms. Default 3000. */
  intervalMs?: number;
  /** Give up after this many ms. Default no timeout. */
  timeoutMs?: number;
  /** Called on each poll with the fresh job. Useful for logging progress. */
  onProgress?: (job: BulkJob) => void;
}

/** Observations only; this contract has no score or acceptance recommendation. */
export interface ValidationCheck { state: 'completed' | 'not_requested' | 'not_applicable' | 'unavailable' | 'failed'; value?: unknown; reason?: string; observed_at?: string }
export interface ValidationChannel { input?: string; normalized?: string; deliverability?: 'deliverable' | 'undeliverable' | 'undetermined'; checks: Record<string, ValidationCheck>; attributes: Record<string, unknown>; observed_at?: string }
export type IPCheck = 'network_data' | 'tor' | 'geolocation' | 'infrastructure' | 'anonymization_catalog' | 'reputation_catalog' | 'reverse_dns' | 'dnsbl';
export interface ValidationInput {
  phone_mode?: "local" | "carrier"; email?: string; phone?: string; ip?: string; default_country?: string; live?: boolean; ip_checks?: IPCheck[] }
export interface ValidationResult { result_format: 'validation-v1'; execution_status: 'completed' | 'partial'; results: Partial<Record<'email' | 'phone' | 'ip', ValidationChannel>>; checked_at?: string; credits_remaining?: number; credits_charged?: number }
