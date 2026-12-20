import { strict as assert } from "node:assert";
import { it } from "node:test";
import { ByeBouncer, ByeBouncerError } from "../src/index.js";

for (const [method, path, field] of [
  ["validateEmail", "verify-email", "email"],
  ["validatePhoneLocal", "verify-phone/local", "phone"],
  ["lookupPhoneCarrier", "verify-phone/carrier", "phone"],
  ["lookupPhoneNetwork", "verify-phone/live", "phone"],
] as const) {
  it(`${method} requests only its service and preserves partial results`, async () => {
    let calls = 0;
    const payload = { result_format: "validation-v1", execution_status: "partial", results: { [field]: { checks: { verification: { state: "unavailable" } }, attributes: {} } } };
    const client = new ByeBouncer({ apiKey: "local_test", fetch: (async (url, init) => {
      calls++;
      assert.equal(String(url), `https://api.byebouncer.com/api/v1/${path}?result_format=validation-v1`);
      assert.equal(init?.method, "POST");
      assert.deepEqual(JSON.parse(init!.body as string), { [field]: "example" });
      return new Response(JSON.stringify(payload), { status: 200, headers: {"content-type":"application/json"} });
    }) as typeof fetch });
    assert.deepEqual(await client[method]("example"), payload);
    assert.equal(calls, 1);
  });

  it(`${method} surfaces provider unavailability without falling back`, async () => {
    let calls = 0;
    const client = new ByeBouncer({ apiKey: "local_test", fetch: (async () => {
      calls++;
      return new Response(JSON.stringify({ error: "service_unavailable" }), { status: 503, headers: {"content-type":"application/json"} });
    }) as typeof fetch });
    await assert.rejects(() => client[method]("example"), (err: unknown) => err instanceof ByeBouncerError && err.status === 503);
    assert.equal(calls, 1);
  });
}
