import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { describe, it } from "node:test";
import { ByeBouncer, InsufficientCreditsError, UnauthorizedError } from "../src/index.js";

it("forwards explicit local IP checks and preserves uncertain catalog findings", async () => {
  const payload = {result_format:"validation-v1", execution_status:"partial", results:{ip:{checks:{anonymization_catalog:{state:"completed",value:"no_match"}},attributes:{}}}};
  const calls: unknown[] = [];
  const client = new ByeBouncer({apiKey:"bb_live_test",fetch:fakeFetch(({body})=>{calls.push(body);return jsonResponse(200,payload);})});
  assert.deepEqual(await client.lookupIP("8.8.8.8",{checks:["network_data","anonymization_catalog"]}),payload);
  await client.validate({ip:"8.8.8.8",ip_checks:["tor"]});
  assert.deepEqual(calls,[{ip:"8.8.8.8",ip_checks:["network_data","anonymization_catalog"]},{ip:"8.8.8.8",ip_checks:["tor"]}]);
});

/** Minimal fake fetch that returns whatever the test rigging queues up. */
function fakeFetch(handler: (req: { url: string; method: string; body?: unknown; headers: Headers }) => Response | Promise<Response>): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(init.body as string) : undefined;
    return handler({ url, method, body, headers: new Headers(init?.headers) });
  }) as typeof fetch;
}

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("ByeBouncer.credits", () => {
  it("preserves the key allocation and shared wallet balance", async () => {
    const client = new ByeBouncer({ apiKey: "bb_live_test", fetch: fakeFetch(() => jsonResponse(200, {
      api_key_id: "key", key_prefix: "bb_live_test", credits: 40, wallet_balance: 500, auto_topup: false,
    })) });
    const balance = await client.credits();
    assert.equal(balance.credits, 40);
    assert.equal(balance.wallet_balance, 500);
  });

  it("creates a hosted checkout with the catalog pack code", async () => {
    const client = new ByeBouncer({ apiKey: "bb_live_test", fetch: fakeFetch(({ url, method, body }) => {
      assert.equal(url, "https://api.byebouncer.com/api/v1/credits/checkout");
      assert.equal(method, "POST");
      assert.deepEqual(body, { pack: "M25" });
      return jsonResponse(200, { transaction_id: "chk_1", checkout_url: "https://checkout.example.test/chk_1" });
    }) });
    const checkout = await client.createCheckout("M25");
    assert.equal(checkout.transaction_id, "chk_1");
  });
});

describe("ByeBouncer.verify", () => {
  it("returns the parsed body on 200", async () => {
    const client = new ByeBouncer({
      apiKey: "bb_live_test",
      baseUrl: "https://api.example.com",
      fetch: fakeFetch(({ url, method, body }) => {
        assert.equal(url, "https://api.example.com/api/v1/verify");
        assert.equal(method, "POST");
        assert.deepEqual(body, { email: "jane@gmail.com" });
        return jsonResponse(200, {
          email: "jane@gmail.com",
          status: "deliverable",
          action: "allow",
          flagged: false,
          signals: ["valid_syntax"],
          domain: { name: "gmail.com", type: "free", disposable: false, free_provider: true, has_mx: true },
          cached: false,
          response_time_ms: 184,
          verified_at: "2026-09-05T23:30:00Z",
          credits_remaining: 4999,
        });
      }),
    });

    const result = await client.verify("jane@gmail.com");
    assert.equal(result.status, "deliverable");
    assert.equal(result.credits_remaining, 4999);
  });

  it("throws UnauthorizedError on 401", async () => {
    const client = new ByeBouncer({
      apiKey: "bb_live_bad",
      fetch: fakeFetch(() => jsonResponse(401, { error: "invalid_api_key" })),
    });
    await assert.rejects(() => client.verify("x@y.com"), (err: unknown) => {
      return err instanceof UnauthorizedError && err.code === "invalid_api_key";
    });
  });

  it("throws InsufficientCreditsError on 402", async () => {
    const client = new ByeBouncer({
      apiKey: "bb_live_test",
      fetch: fakeFetch(() =>
        jsonResponse(402, { error: "insufficient_credits", credits_remaining: 0 })
      ),
    });
    await assert.rejects(() => client.verify("x@y.com"), (err: unknown) => {
      return (
        err instanceof InsufficientCreditsError && err.creditsRemaining === 0 && err.status === 402
      );
    });
  });
});

describe("ByeBouncer.bulk", () => {
  it("posts the emails and returns the created job", async () => {
    const client = new ByeBouncer({
      apiKey: "bb_live_test",
      fetch: fakeFetch(({ body, headers }) => {
        assert.deepEqual((body as { emails: string[] }).emails, ["a@x.com", "b@y.com"]);
        assert.equal(headers.get("Idempotency-Key"), "import-2026-09-09");
        return jsonResponse(202, {
          job: {
            id: "job_1",
            source: "api",
            status: "pending",
            total_emails: 2,
            processed: 0,
            valid: 0,
            invalid: 0,
            unknown: 0,
            credits_debited: 2,
            credits_refunded: 0,
            result_available: false,
            created_at: "2026-09-05T00:00:00Z",
            expires_at: "2026-09-12T00:00:00Z",
          },
          estimated_seconds: 5,
        });
      }),
    });
    const { job } = await client.bulk({ emails: ["a@x.com", "b@y.com"] }, "import-2026-09-09");
    assert.equal(job.id, "job_1");
    assert.equal(job.status, "pending");
  });

  it("exposes a generated webhook secret", async () => {
    const client = new ByeBouncer({
      apiKey: "bb_live_test",
      fetch: fakeFetch(() =>
        jsonResponse(202, {
          job: {
            id: "job_1",
            source: "api",
            status: "pending",
            total_emails: 1,
            processed: 0,
            valid: 0,
            invalid: 0,
            unknown: 0,
            credits_debited: 1,
            credits_refunded: 0,
            result_available: false,
            created_at: "2026-09-05T00:00:00Z",
            expires_at: "2026-09-12T00:00:00Z",
          },
          estimated_seconds: 5,
          webhook_secret: "generated-secret",
        })
      ),
    });

    const created = await client.bulk({
      emails: ["a@x.com"],
      webhook_url: "https://example.com/webhook",
    });
    assert.equal(created.webhook_secret, "generated-secret");
  });
});

describe("ByeBouncer.bulkWaitForCompletion", () => {
  it("polls until the job reaches a terminal status", async () => {
    let calls = 0;
    const client = new ByeBouncer({
      apiKey: "bb_live_test",
      fetch: fakeFetch(() => {
        calls++;
        const status = calls < 3 ? "processing" : "completed";
        return jsonResponse(200, {
          job: {
            id: "job_1",
            source: "api",
            status,
            total_emails: 3,
            processed: status === "completed" ? 3 : calls,
            valid: 3,
            invalid: 0,
            unknown: 0,
            credits_debited: 3,
            credits_refunded: 0,
            result_available: status === "completed",
            created_at: "2026-09-05T00:00:00Z",
            expires_at: "2026-09-12T00:00:00Z",
          },
        });
      }),
    });

    const final = await client.bulkWaitForCompletion("job_1", { intervalMs: 5 });
    assert.equal(final.status, "completed");
    assert.equal(calls, 3);
  });
});

describe("ByeBouncer IP validator", () => {
  it("posts and parses verifyIP", async () => {
    const client = new ByeBouncer({
      apiKey: "bb_live_test",
      baseUrl: "https://api.example.com",
      fetch: fakeFetch(({ url, method, body }) => {
        assert.equal(url, "https://api.example.com/api/v1/verify-ip");
        assert.equal(method, "POST");
        assert.deepEqual(body, { ip: "8.8.8.8" });
        return jsonResponse(200, {
          ip: "8.8.8.8", version: 4, status: "ok", score: 0, risk: "low",
          classification: { scope: "public", is_bogon: false, is_cgnat: false },
          network: { asn: 15169, fcrdns_valid: true },
          reputation: { listed: true, listed_on: ["zen.spamhaus.org"], tor_exit: false, dnsbl: [{provider:"ZEN",zone:"zen.spamhaus.org",state:"listed",codes:["127.0.0.10"],categories:["PBL"],affects_score:false}] },
          signals: [], checked_at: "2026-09-12T00:00:00Z", credits_remaining: 99,
        });
      }),
    });
    const result = await client.verifyIP("8.8.8.8");
    assert.equal(result.network.asn, 15169);
    assert.deepEqual(result.reputation.dnsbl?.[0].categories, ["PBL"]);
    assert.equal(result.reputation.dnsbl?.[0].affects_score, false);
    assert.equal(result.credits_remaining, 99);
  });

  it("posts and parses verifyPhone", async () => {
    const fetchMock = fakeFetch(({ url, method, body }) => {
      assert.equal(url, "https://api.test/api/v1/verify-phone");
      assert.equal(method, "POST");
      assert.deepEqual(body, { phone: "612345678", default_country: "ES" });
      return jsonResponse(200, {
        phone_hash: "a".repeat(64),
        normalized_e164: "+34612345678",
        is_valid: true,
        status: "valid",
        country: "ES",
        country_calling_code: 34,
        line_type: "mobile",
        signals: ["valid_format"],
        level: "l1",
        cached: false,
        credits_remaining: 98,
        response_time_ms: 1,
        verified_at: "2026-09-13T00:00:00Z",
      });
    });
    const client = new ByeBouncer({
      apiKey: "bb_live_test", baseUrl: "https://api.test", fetch: fetchMock,
    });
    const result = await client.verifyPhone("612345678", "ES");
    assert.equal(result.country, "ES");
  });

  it("sends enriched phone context and exposes enriched fields", async () => {
    const client = new ByeBouncer({
      apiKey: "bb_live_test",
      baseUrl: "https://api.test",
      fetch: fakeFetch(({ body }) => {
        assert.deepEqual(body, {
          phone: "612345678",
          default_country: "ES",
          expected_country: "ES",
          ip_country: "AR",
          ip: "181.46.0.1",
        });
        return jsonResponse(200, {
          phone: "612345678", is_valid: true, status: "valid",
          line_type: "mobile", signals: [], level: "l2", cached: false,
          credits_remaining: 97, response_time_ms: 20,
          verified_at: "2026-09-21T00:00:00Z", score: 85,
          verdict: "high", whatsapp: "likely", reasons: [], flags: [],
          duration_ms: 20, checked_at: "2026-09-21T00:00:00Z",
          provider_data: { carrier: { http_status: 200, complete: true, received_at: "2026-09-21T00:00:00Z", body: { future_field: false } } },
        });
      }),
    });
    const result = await client.verifyPhone("612345678", {
      default_country: "ES", expected_country: "ES",
      ip_country: "AR", ip: "181.46.0.1",
    });
    assert.equal(result.score, 85);
    assert.deepEqual(result.provider_data?.carrier?.body, { future_field: false });
    assert.equal(result.verdict, "high");
  });

  it("manages the phone blacklist", async () => {
    let calls = 0;
    const client = new ByeBouncer({
      apiKey: "bb_live_test", baseUrl: "https://api.test",
      fetch: fakeFetch(({ method, body }) => {
        calls++;
        if (calls === 1) {
          assert.equal(method, "POST");
          assert.deepEqual(body, { phone: "612345678", default_country: "ES", reason: "spam" });
          return jsonResponse(200, { phone_hash: "a".repeat(64), blacklisted: true });
        }
        assert.equal(method, "DELETE");
        assert.deepEqual(body, { phone: "612345678", default_country: "ES" });
        return jsonResponse(200, { phone_hash: "a".repeat(64), blacklisted: false, removed: true });
      }),
    });
    await client.addPhoneBlacklist({ phone: "612345678", default_country: "ES", reason: "spam" });
    const removed = await client.removePhoneBlacklist("612345678", "ES");
    assert.equal(removed.removed, true);
  });

  // bulk IP y bulk phone fueron retirados del servidor el 2026-10-03 (bulk solo
  // email). Las stubs del SDK ahora tiran error inmediato en vez de ir al
  // backend; estos tests validan la deprecación.
  it("bulkIP throws a clear retired-method error", async () => {
    const client = new ByeBouncer({ apiKey: "bb_live_test", baseUrl: "https://api.example.com" });
    await assert.rejects(
      () => client.bulkIP({ ips: ["8.8.8.8"] }, "ip-import-1"),
      /retired on 2026-10-03/
    );
  });

  it("bulkPhone throws a clear retired-method error", async () => {
    const client = new ByeBouncer({ apiKey: "bb_live_test", baseUrl: "https://api.example.com" });
    await assert.rejects(
      () => client.bulkPhone({ phones: ["+5491155551234"], default_country: "AR" }, "phone-import-1"),
      /retired on 2026-10-03/
    );
  });
});

describe("published entry points", () => {
  it("loads both ESM and CommonJS builds", async () => {
    const esm = await import("../dist/index.js");
    const require = createRequire(import.meta.url);
    const cjs = require("..") as typeof esm;

    assert.equal(typeof esm.ByeBouncer, "function");
    assert.equal(typeof cjs.ByeBouncer, "function");
  });
});


describe("factual validation contract", () => {
 it("preserves email routing and partial SMTP observations",async()=>{
  const response={result_format:"validation-v1",execution_status:"partial",results:{email:{normalized:"José@xn--bcher-kva.de",deliverability:"undetermined",checks:{smtp:{state:"unavailable",reason:"smtputf8_unsupported"}},attributes:{requires_smtputf8:true,mail_hosting:"microsoft",mx_records:[{host:"mx.example.com",pref:10}],catalog_version:"fixture"}}}};
  const client=new ByeBouncer({apiKey:"local_test",fetch:fakeFetch(({body})=>{assert.deepEqual(body,{email:"José@bücher.de"});return jsonResponse(200,response)})});
  assert.deepEqual(await client.validateEmail("José@bücher.de"),response);
 });
 it("selects validation-v1 for each field and preserves observations", async () => {
  const paths: string[] = [];
  const response = {result_format:"validation-v1",execution_status:"partial",results:{phone:{checks:{carrier:{state:"unavailable"}},attributes:{}}}};
  const client = new ByeBouncer({apiKey:"local_test",fetch:fakeFetch(({url})=>{paths.push(new URL(url).pathname);assert.equal(new URL(url).searchParams.get("result_format"),"validation-v1");return jsonResponse(200,response)})});
  for (const result of [await client.validate({phone:"+34612345678"}),await client.validateEmail("person@example.test"),await client.validatePhone("+34612345678"),await client.lookupIP("192.0.2.1")]) {
   assert.deepEqual(result,response); assert.equal(Object.hasOwn(result,"score"),false);
  }
  assert.deepEqual(paths,["/api/v1/lead/verify","/api/v1/verify-email","/api/v1/verify-phone","/api/v1/verify-ip"]);
 });
 it("rejects empty input without making a paid request",async()=>{
  const client = new ByeBouncer({apiKey:"local_test",fetch:fakeFetch(()=>{assert.fail("unexpected request")})});
  await assert.rejects(()=>client.validate({}),/at least one/);
 });
 it("preserves API errors on the new contract",async()=>{
  const client = new ByeBouncer({apiKey:"local_test",fetch:fakeFetch(()=>jsonResponse(402,{error:"insufficient_credits"}))});
  await assert.rejects(()=>client.validateEmail("person@example.test"),InsufficientCreditsError);
 });
 it("selects the factual CSV without changing legacy bulk payload",async()=>{
  const client = new ByeBouncer({apiKey:"local_test",fetch:fakeFetch(({url,body,headers})=>{
   assert.equal(new URL(url).searchParams.get("result_format"),"validation-v1");
   assert.deepEqual(body,{emails:["person@example.test"]});assert.equal(headers.get("Idempotency-Key"),"fixture");return jsonResponse(202,{job:{id:"test"}});
  })});
  await client.bulk({emails:["person@example.test"],result_format:"validation-v1"},"fixture");
 });
});


describe("validation format negotiation",()=>{
 it("rejects an old server response instead of silently exposing legacy scores",async()=>{
  const client=new ByeBouncer({apiKey:"local_test",fetch:fakeFetch(()=>jsonResponse(200,{status:"deliverable",action:"allow"}))});
  await assert.rejects(()=>client.validateEmail("person@example.test"),/did not return validation-v1/);
 });
});
