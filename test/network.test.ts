import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { createServer, type RequestListener, type ServerResponse } from "node:http";
import { it } from "node:test";
import { ByeBouncer, ByeBouncerError } from "../src/index.js";

async function withServer(handler: RequestListener, check: (baseUrl: string) => Promise<void>) {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address !== "string");
  try {
    await check(`http://127.0.0.1:${address.port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

function json(res: ServerResponse, body: unknown) {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

function slowResponse(res: ServerResponse, phase: "headers" | "body", contentType: string, body: string) {
  if (phase === "body") {
    res.writeHead(200, { "Content-Type": contentType });
    res.flushHeaders();
  }
  setTimeout(() => {
    if (res.destroyed) return;
    if (phase === "headers") res.writeHead(200, { "Content-Type": contentType });
    res.end(body);
  }, 1000).unref();
}

const credits = { api_key_id: "test", key_prefix: "test", credits: 50, auto_topup: false };
const job = { id: "job_1", status: "completed", result_available: true };
const csv = "email,status\nsdk@example.test,deliverable\n";

for (const phase of ["headers", "body"] as const) {
  it(`aborts an API request while waiting for ${phase}`, async () => {
    let requests = 0;
    await withServer((_req, res) => {
      requests++;
      slowResponse(res, phase, "application/json", JSON.stringify(credits));
    }, async (baseUrl) => {
      const client = new ByeBouncer({ apiKey: "local_test", baseUrl, timeoutMs: 200 });
      await assert.rejects(client.credits(), { name: "AbortError" });
      assert.equal(requests, 1, "A potentially billable request must not be retried");
    });
  });

  it(`aborts a CSV download while waiting for ${phase}`, async () => {
    await withServer((req, res) => {
      if (req.url === "/results.csv") {
        assert.equal(req.headers.authorization, undefined, "Do not forward API keys to storage");
        slowResponse(res, phase, "text/csv", csv);
      } else if (req.url?.endsWith("/download")) {
        json(res, { url: `http://${req.headers.host}/results.csv`, expires_in_seconds: 60 });
      } else {
        json(res, { job });
      }
    }, async (baseUrl) => {
      const client = new ByeBouncer({ apiKey: "local_test", baseUrl, timeoutMs: 200 });
      await assert.rejects(client.bulkAndWait({ emails: ["sdk@example.test"] }), { name: "AbortError" });
    });
  });
}

it("downloads a completed bulk job without forwarding credentials to storage", async () => {
  await withServer((req, res) => {
    if (req.url === "/results.csv") {
      assert.equal(req.headers.authorization, undefined);
      res.writeHead(200, { "Content-Type": "text/csv" });
      res.end(csv);
      return;
    }
    assert.equal(req.headers.authorization, "Bearer local_test");
    if (req.url?.endsWith("/download")) {
      json(res, { url: `http://${req.headers.host}/results.csv`, expires_in_seconds: 60 });
    } else {
      json(res, { job });
    }
  }, async (baseUrl) => {
    const client = new ByeBouncer({ apiKey: "local_test", baseUrl });
    const result = await client.bulkAndWait({ emails: ["sdk@example.test"] });
    assert.equal(result.csv, csv);
  });
});

it("reports the installed SDK version in API requests", async () => {
  const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  await withServer((req, res) => {
    assert.equal(req.headers["user-agent"], `byebouncer-node/${version}`);
    json(res, credits);
  }, async (baseUrl) => {
    assert.equal((await new ByeBouncer({ apiKey: "local_test", baseUrl }).credits()).credits, 50);
  });
});

for (const status of [200, 502]) {
  it(`handles malformed JSON with HTTP ${status}`, async () => {
    await withServer((_req, res) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end("{broken");
    }, async (baseUrl) => {
      const client = new ByeBouncer({ apiKey: "local_test", baseUrl });
      await assert.rejects(client.credits(), (error: unknown) => {
        return error instanceof ByeBouncerError && error.status === status &&
          error.code === (status === 200 ? "invalid_response" : "http_502");
      });
    });
  });
}
