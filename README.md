# MoMo Proof + Demo Lender (Fictional)

License: Apache-2.0 (see [LICENSE](./LICENSE)).

Open Agentic Web Challenge entry: **"Prove your income without showing your messages."**

## Live demo (two separate HTTPS origins)

- **MoMo Proof (borrower site)**: https://momo-proof-oaw.vercel.app/ (agent network: `https://momo-proof-oaw.vercel.app/momo_proof`)
- **Demo Lender (Fictional, peer site)**: https://demo-lender-oaw.vercel.app/ (agent network: `https://demo-lender-oaw.vercel.app/demo_lender`)

Both sites pass the upstream `build_network.mjs --check` and cross-origin `check_partner.mjs` checks in both directions, with `Access-Control-Allow-Origin: *` on public agent files and `Content-Security-Policy: default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'` on `runtime/sandbox-worker.js`.

## What it does and who it is for

Millions of people in Ghana earn and spend through MTN Mobile Money (MoMo) and have no payslip or formal credit file. To apply for a small working-capital loan, they either hand a lender months of private SMS messages or get turned away.

This project runs **two independent Open Agentic Web sites on two separate origins**, each with its own browser-hosted agent network:

1. **MoMo Proof** (borrower site, `sites/momo-proof/`): parses an MTN MoMo statement PDF (or pasted text) and optional MoMo SMS locally in the browser tab, merges MoMo Boost overdraft fees by transaction ID, flags unreadable lines without guessing, and lets the borrower review and approve **only 10 aggregate cash-flow fields** (`SharedProofSummary`). Raw SMS, transaction rows, monthly totals, phone numbers, and counterparty names never leave the tab. The 10 fields leave only after approval: to Demo Lender, and to the AI provider the visitor picked, which also gets the weekly limit. Before approval the page's own assistant can't read any figure either.
2. **Demo Lender (Fictional)** (peer site, `sites/demo-lender/`): a clearly labelled fictional micro-lender that quotes deterministic GHS offers from a published 3-tier rule table, negotiates counter-offers strictly within tier caps (max 3 rounds per summary in a browser tab, counted by the site and not by the caller), and produces a `DEMO_OFFER_ONLY` offer letter. No money moves and nothing is signed.

### Why agents

Plain static pages cannot do this flow cleanly: the borrower's agents inspect private local data inside the browser tab, enforce a consent boundary across origins (with the browser's consent card shown before any network request), and compare or negotiate loan terms against the borrower's weekly repayment limit on their behalf. When MoMo Proof's agent suggests a longer term, it has to get Demo Lender's answer before the borrower can accept: the page records what Demo Lender's own site returned for the approved summary, and refuses to make a letter for any other terms. That is a check in the borrower's browser, not a signature.

## Honest limit

**Cash-flow summaries are self-reported and unverified.** Demo Lender cannot cryptographically prove that an uploaded statement PDF or pasted SMS is genuine. A production version requires a signed statement from the mobile money provider or an open data-sharing API. This demo proves the cross-origin protocol, consent boundary, deterministic rule-table underwriting, and privacy architecture.

## Architecture

| Site | Network | Front agent | Specialists | Website actions |
| --- | --- | --- | --- | --- |
| `sites/momo-proof/` | `momo_proof` | `momo_advocate` | `statement_reader`, `cashflow_summariser` | Local: `get_proof_state`, `get_approved_summary`, `evaluate_borrower_offer`, `accept_offer` (`irreversible`). Bridge (`read` only, Demo Lender origin only): `get_approved_summary` |
| `sites/demo-lender/` | `demo_lender` | `lender_underwriter` | `offer_clerk` | Local: `get_lender_rules`, `calculate_loan_offer`, `evaluate_counter_offer`, `issue_offer_letter` (`irreversible`). Bridge (`read` only, open to any origin): `get_lender_rules`, `calculate_loan_offer`, `evaluate_counter_offer` |

Core pure-TypeScript domain library (`src/`, zero runtime dependencies):

- `src/statement.ts`: MTN MoMo 90-day statement parser (comma amounts, wrapped names, split `INTEROPERABILITY PULL OVA`, explicit `unread` array).
- `src/sms.ts`: MTN MoMo SMS parser (6 templates including both MoMo Boost overdraft variants; ignores MTN bundle/promo adverts; flags unknown lines).
- `src/merge.ts`: merges statement and SMS records by 11-digit transaction ID, preserving `boostFee` without double-counting.
- `src/summary.ts`: exact monthly and overall cash-flow aggregation (integer-cents math).
- `src/consent.ts`: `buildSharedSummary` and `validateSharedSummary` allowlist (strictly 10 aggregate fields + `unverifiedSelfReported: true`; rejects raw or extra keys).
- `src/lender.ts`: deterministic published `LENDER_RULE_TABLE` (Tiers A, B, C), integer-pesewa pricing, and explicit decline reasons.
- `src/negotiation.ts`: borrower weekly-limit evaluator, `checkOfferAgainstRules` (re-prices any offer from the rate card before MoMo Proof shows or accepts it), bounded lender counter-offer evaluator (3-round cap), and `DEMO_OFFER_ONLY` offer letter builder.
- `src/sample-run.ts`: the sample run for visitors with no AI key. It answers the assistant's model calls inside the page from a fixed script, marked as a mock model. The website tools, the permission card, Demo Lender's quotes and the accept dialog are the real ones.
- `src/resend.ts`: if the AI provider sends no answer for 20 seconds, both sites send that same AI call once more, use whichever answers first and cancel the other. An error in the first 20 seconds is shown at once and not resent. After that, an error waits for the other call. A model at a localhost address is never sent a second copy. A resent call can use your key twice.

Statement PDFs are read by a copy of [pdf.js](https://github.com/mozilla/pdf.js) (Apache-2.0) in `sites/momo-proof/vendor/pdfjs/`. It is loaded only when you pick a PDF, and it runs in its own worker (`pdf-worker.js`), never on the page. That worker's security policy lets it load this site's own files and blocks every other connection, and a worker can't read the page's saved AI key. A page with no readable text, or a row whose date can't be read, is shown under Unread lines and counted, never dropped quietly. The reader is tested on invented statements in the MTN layout, including one with 430 rows. No real statement is in this repo.

Each site ships an unchanged copy of the Open Agentic Web browser runtime (`runtime/`), zero third-party CDN scripts, and `peer_policy.mode: "closed"` with exact `allowed_peers`.

## Requirements

- Node.js 22+ (tested on Node.js 24)
- Visitor BYOK key for live LLM chat (OpenRouter, Otari, or any CORS-enabled OpenAI-compatible router); both sites also work directly without an AI key for local parsing, consent review, and deterministic rule-table calculation.

## Quick start (local two-origin run)

1. Install dev dependencies (TypeScript, and pdf.js for the copy the build puts in the site):

   ```bash
   npm install
   ```

2. Run typecheck, site network validation, and the test suite:

   ```bash
   npm run typecheck
   npm run check:sites
   npm test
   ```

3. Serve both sites on **distinct loopback hostnames** (`127.0.0.1` and `localhost`) so browser cookies stay isolated between origins. From the parent folder that contains the upstream `agentic-web` scripts (or any static server sending `Access-Control-Allow-Origin: *` on JSON files and no `X-Frame-Options` on `bridge/action-bridge.html`):

   ```bash
   # Terminal 1 (MoMo Proof)
   node ../upstream/skills/agentify-website/scripts/serve_site.mjs sites/momo-proof --host 127.0.0.1 --port 8080

   # Terminal 2 (Demo Lender - Fictional)
   node ../upstream/skills/agentify-website/scripts/serve_site.mjs sites/demo-lender --host localhost --port 8081
   ```

4. Open `http://127.0.0.1:8080/` (MoMo Proof) and `http://localhost:8081/` (Demo Lender).
5. On MoMo Proof, click **Load sample data** (no personal data needed), confirm zero outgoing network requests in DevTools, check the 10 numbers under **What the lender can see** (marked "Not shared yet"), then click **Approve and share**.
6. No AI key? Under **Assistant**, click **Try it without a key** and use the three steps in order. The replies are scripted, everything else runs for real.
7. With a key: add your BYOK key under **AI model settings** and ask the assistant to request an offer from Demo Lender (Fictional) or apply from Demo Lender's page.

## Deploying to two public HTTPS origins

Before hosting on two public HTTPS origins (for example, GitHub Pages and Vercel):

1. Switch origins using the included helper (for local testing or new custom domains):

   ```bash
   node scripts/set-origins.mjs --momo https://momo-proof-oaw.vercel.app --lender https://demo-lender-oaw.vercel.app
   ```

2. Rebuild and check all generated network and discovery files:

   ```bash
   npm run build:sites
   npm run check:sites
   ```

3. Ensure your host sends `Access-Control-Allow-Origin: *` on `agent-manifest.json`, `*.network.json`, `links.json`, `agent-mcp.json`, and `.well-known/*`, sends no `X-Frame-Options` on `bridge/action-bridge.html`, and sends `Content-Security-Policy: default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'` on `runtime/sandbox-worker.js`.

## Project scripts

| Script | What it runs |
| --- | --- |
| `npm run typecheck` | `tsc --noEmit` across `src/` and `test/` |
| `npm test` | `node --test` (147 tests) |
| `npm run build:sites` | Compiles `src/*.ts` to browser ESM `lib/` and runs upstream `build_network.mjs` on both sites |
| `npm run check:sites` | Runs upstream `build_network.mjs --check` on both sites (fails if any generated file drifts) |

## Reusing the Ghana MTN MoMo parser (community module)

The parser and 10-field consent boundary in `src/` have zero runtime dependencies and run in both Node.js 22+ and browsers (`sites/momo-proof/lib/`):

```ts
import {
  parseStatement,
  parseSms,
  mergeSources,
  summarise,
  buildSharedSummary,
} from "./src/index.ts";

const stmt = parseStatement(statementText);
const sms = parseSms(smsText);
const transactions = mergeSources(stmt.transactions, sms.transactions);
const summary = summarise(transactions, {
  from: "2026-08",
  to: "2026-10",
  unreadCount: stmt.unread.length + sms.unread.length,
});
const approved10Fields = buildSharedSummary(summary);
```

## Notice

Demo Lender is entirely fictional and does not represent any real bank, fintech, or mobile money lender. All built-in demo statements and SMS use invented names, numbers, and transaction IDs.
