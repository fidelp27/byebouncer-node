// Simple example: verify a single email.
// Run: BB_API_KEY=bb_live_... node examples/verify.mjs

import { ByeBouncer } from "@bye_bouncer/sdk";

const client = new ByeBouncer({ apiKey: process.env.BB_API_KEY });

const result = await client.verify("user@gmail.com");
console.log(`${result.email} → ${result.status} (${result.action})`);
console.log(`Signals: ${result.signals.join(", ")}`);
console.log(`Credits left: ${result.credits_remaining}`);
