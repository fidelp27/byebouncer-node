// Bulk example: enqueue, wait for completion, download the CSV.
// Only recommended for small jobs (<5k emails). For larger jobs use a webhook.
// Run: BB_API_KEY=bb_live_... node examples/bulk.mjs

import { ByeBouncer } from "@bye_bouncer/sdk";
import { writeFileSync } from "node:fs";

const client = new ByeBouncer({ apiKey: process.env.BB_API_KEY });

const { job, csv } = await client.bulkAndWait(
  {
    emails: ["a@gmail.com", "b@outlook.com", "invalid@nomxexists.tld"],
    filename: "sdk_example.csv",
  },
  {
    intervalMs: 3000,
    onProgress: (j) =>
      console.log(`[${j.status}] ${j.processed}/${j.total_emails}`),
  }
);

console.log(`Done: valid=${job.valid} invalid=${job.invalid} unknown=${job.unknown}`);
writeFileSync("results.csv", csv);
console.log("Saved results.csv");
