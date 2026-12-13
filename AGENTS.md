# MoMo Proof (Open Agentic Web Challenge)

Two static agentic websites: MoMo Proof (borrower reads their MTN MoMo statement and SMS in the browser and shares only an approved cash-flow summary) and Demo Lender (a fictional lender whose agent negotiates an offer). Public repo, Apache-2.0.

## Rules for every agent working here

- Never commit, push or run git commands that change history. Leave changes uncommitted for review.
- Never read, copy or ask for real financial data. Test data comes only from the invented samples in `../sms-formats.md`. Never open files under `C:\Users\Cheri\.claude\uploads` or any `private` folder.
- No secrets in files. No API keys anywhere in this repo.
- TypeScript on Node 24 with native type stripping (erasable syntax only: no enums, no namespaces, no parameter properties). Tests with `node --test`. No runtime dependencies unless the task allows one.
- Pure functions for parsing and maths; keep I/O thin. Specific error messages.
- No code comments unless the surrounding code has them.
- Every behaviour has a test for the success path and each error branch. Tests must be able to fail.
- When done, write your report to the path the task names.

## Commands

- Test: `npm test`
- Type check: `npx tsc --noEmit` (once `tsconfig.json` exists)
