import { describe, it } from "node:test";
import * as assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { ActionRegistry } from "../sites/momo-proof/runtime/actions.js";
import { AgentNetwork, validateNetwork } from "../sites/momo-proof/runtime/kernel.js";
import {
  APPROVED_SUMMARY_STORAGE_KEY,
  createProofStore,
} from "../sites/momo-proof/state.js";
import { registerActions as registerMomoSiteActions } from "../sites/momo-proof/site-actions.js";
import {
  CALLERS as MOMO_BRIDGE_CALLERS,
  registerActions as registerMomoBridgeActions,
} from "../sites/momo-proof/bridge/bridge-actions.js";
import { createLenderStore } from "../sites/demo-lender/state.js";
import { registerActions as registerLenderSiteActions } from "../sites/demo-lender/site-actions.js";
import {
  CALLERS as LENDER_BRIDGE_CALLERS,
  registerActions as registerLenderBridgeActions,
} from "../sites/demo-lender/bridge/bridge-actions.js";

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

async function readJson(relativePath) {
  return JSON.parse(await readFile(path.join(appDir, relativePath), "utf8"));
}

async function runAction(registry, scope, name, args) {
  const ref = `${scope.base.replace(/\/$/, "")}/${encodeURIComponent(scope.network)}#${name}`;
  const plan = registry.prepare({ kind: "action", action: ref, arguments: args });
  const receipts = await registry.execute(plan, async () => true, `test-${name}`);
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].status, "succeeded");
  return receipts[0].result;
}

describe("published agent networks and manifests", () => {
  it("validates both compiled networks with the runtime kernel and enforces closed peer policy", async () => {
    const momoManifest = await readJson("sites/momo-proof/agent-manifest.json");
    const momoNetworkJson = await readJson("sites/momo-proof/momo_proof.network.json");
    const momoNetwork = new AgentNetwork(momoNetworkJson, "momo_proof");
    assert.deepEqual(validateNetwork(momoNetwork).errors, []);
    assert.equal(momoNetwork.findFrontMan(), "momo_advocate");
    assert.equal(momoManifest.peer_policy.mode, "closed");
    assert.equal(momoManifest.allowed_peers.length, 1);

    const lenderManifest = await readJson("sites/demo-lender/agent-manifest.json");
    const lenderNetworkJson = await readJson("sites/demo-lender/demo_lender.network.json");
    const lenderNetwork = new AgentNetwork(lenderNetworkJson, "demo_lender");
    assert.deepEqual(validateNetwork(lenderNetwork).errors, []);
    assert.equal(lenderNetwork.findFrontMan(), "lender_underwriter");
    assert.equal(lenderManifest.peer_policy.mode, "closed");
    assert.equal(lenderManifest.allowed_peers.length, 1);
    assert.notEqual(momoManifest.allowed_peers[0], lenderManifest.allowed_peers[0]);
  });

  it("tells both front agents to keep links outside italics and bold, which the chat shows as plain text", async () => {
    const networks = [
      ["sites/momo-proof/momo_proof.network.json", "momo_advocate"],
      ["sites/demo-lender/demo_lender.network.json", "lender_underwriter"],
    ];
    for (const [file, front] of networks) {
      const network = await readJson(file);
      const agent = network.tools.find((tool) => tool.name === front);
      assert.match(agent.instructions, /Write a link as \[name\]\(url\) on its own, never inside italics or bold\./);
    }
  });

  it("tells both front agents to link the partner's page, not its network address, and keep MoMo replies short", async () => {
    const networks = [
      ["sites/momo-proof/momo_proof.network.json", "momo_advocate", "partnerLinks.demoLender", "/demo_lender"],
      ["sites/demo-lender/demo_lender.network.json", "lender_underwriter", "partnerLinks.momoProof", "/momo_proof"],
    ];
    for (const [file, front, field, address] of networks) {
      const network = await readJson(file);
      const agent = network.tools.find((tool) => tool.name === front);
      assert.ok(agent.instructions.includes(`Link the partner only with ${field}, never an address ending in ${address}.`), file);
    }
    const momo = (await readJson("sites/momo-proof/momo_proof.network.json")).tools.find((tool) => tool.name === "momo_advocate");
    assert.ok(momo.instructions.includes("Keep replies to three short paragraphs or fewer, with no headings."));
  });

  it("sends each network address to the site's home page, so an agent link to it never 404s", async () => {
    for (const [site, network] of [["momo-proof", "momo_proof"], ["demo-lender", "demo_lender"]]) {
      const config = await readJson(`sites/${site}/vercel.json`);
      assert.deepEqual(
        (config.redirects || []).find((r) => r.source === `/${network}`),
        { source: `/${network}`, destination: "/", permanent: false },
        site,
      );
    }
  });

  it("registers every manifest agentTool in site-actions and keeps bridge actions strictly read-only", async () => {
    const momoManifest = await readJson("sites/momo-proof/agent-manifest.json");
    const momoRegistry = new ActionRegistry();
    const momoScope = {
      origin: "http://127.0.0.1:8080",
      base: "http://127.0.0.1:8080/",
      network: "momo_proof",
    };
    registerMomoSiteActions(
      { register: (def) => momoRegistry.register(momoScope, def) },
      createProofStore(),
    );
    const momoRegistered = momoRegistry.catalog(momoScope).map((item) => item.name).sort();
    assert.deepEqual(momoRegistered, [...momoManifest.actions.agentTools].sort());

    const momoBridgeRegistry = new ActionRegistry();
    registerMomoBridgeActions(
      { register: (def) => momoBridgeRegistry.register(momoScope, def) },
      makeMemoryStorage(),
    );
    const momoBridgeActions = momoBridgeRegistry.catalog(momoScope);
    assert.deepEqual(
      momoBridgeActions.map((item) => item.name).sort(),
      ["get_approved_summary", "get_proof_schema"],
    );
    for (const action of momoBridgeActions) {
      assert.equal(action.effect, "read");
      assert.equal(action.availability, "bridge");
    }
    assert.deepEqual(MOMO_BRIDGE_CALLERS, momoManifest.allowed_peers);

    const lenderManifest = await readJson("sites/demo-lender/agent-manifest.json");
    const lenderRegistry = new ActionRegistry();
    const lenderScope = {
      origin: "http://localhost:8081",
      base: "http://localhost:8081/",
      network: "demo_lender",
    };
    registerLenderSiteActions(
      { register: (def) => lenderRegistry.register(lenderScope, def) },
      createLenderStore(),
    );
    const lenderRegistered = lenderRegistry.catalog(lenderScope).map((item) => item.name).sort();
    assert.deepEqual(lenderRegistered, [...lenderManifest.actions.agentTools].sort());

    const lenderBridgeRegistry = new ActionRegistry();
    registerLenderBridgeActions({
      register: (def) => lenderBridgeRegistry.register(lenderScope, def),
    });
    const lenderBridgeActions = lenderBridgeRegistry.catalog(lenderScope);
    assert.deepEqual(
      lenderBridgeActions.map((item) => item.name).sort(),
      ["calculate_loan_offer", "evaluate_counter_offer", "get_lender_rules"],
    );
    for (const action of lenderBridgeActions) {
      assert.equal(action.effect, "read");
      assert.equal(action.availability, "bridge");
    }
    assert.deepEqual(LENDER_BRIDGE_CALLERS, ["*"]);
  });

  it("enforces privacy on MoMo Proof bridge and executes the full cross-site negotiation flow", async () => {
    const storage = makeMemoryStorage();
    const momoScope = {
      origin: "http://127.0.0.1:8080",
      base: "http://127.0.0.1:8080/",
      network: "momo_proof",
    };
    const lenderScope = {
      origin: "http://localhost:8081",
      base: "http://localhost:8081/",
      network: "demo_lender",
    };

    const momoBridgeRegistry = new ActionRegistry();
    registerMomoBridgeActions(
      { register: (def) => momoBridgeRegistry.register(momoScope, def) },
      storage,
    );
    const beforeApprove = await runAction(momoBridgeRegistry, momoScope, "get_approved_summary", {});
    assert.equal(beforeApprove.ok, false);

    storage.setItem(
      APPROVED_SUMMARY_STORAGE_KEY,
      JSON.stringify({
        periodFrom: "2026-08",
        periodTo: "2026-10",
        monthCount: 3,
        averageMonthlyInflow: 2800,
        monthsPositive: 3,
        monthsWithIncome: 3,
        monthsEndedNegative: 0,
        boostUsesTotal: 0,
        unreadCount: 0,
        unverifiedSelfReported: true,
        transactions: ["leaked raw tx"],
      }),
    );
    const tampered = await runAction(momoBridgeRegistry, momoScope, "get_approved_summary", {});
    assert.equal(tampered.ok, false);
    assert.match(tampered.reason, /Unexpected field in shared summary: transactions/);

    const proofStore = createProofStore();
    const statementText = [
      "5 Aug 2026 09:00 MOMO USER +233 24 00 00 00 1",
      "CLIENT",
      "ONE",
      "+2,600.00 90000001001 GHS 0.00 GHS 0.00 GHS 2,600.00 invoice",
      "12 Sep 2026 11:00 MOMO USER +233 24 00 00 00 2",
      "CLIENT",
      "TWO",
      "+2,800.00 90000001002 GHS 0.00 GHS 0.00 GHS 5,400.00 invoice",
      "18 Oct 2026 14:30 MOMO USER +233 24 00 00 00 3",
      "CLIENT",
      "THREE",
      "+3,000.00 90000001003 GHS 0.00 GHS 0.00 GHS 8,400.00 invoice",
    ].join("\n");

    proofStore.loadSources({ statementText, from: "2026-08", to: "2026-10" });
    proofStore.setMaxWeeklyPayment(200);
    const approved = proofStore.approveSummary();
    assert.equal(approved.ok, true);
    storage.setItem(APPROVED_SUMMARY_STORAGE_KEY, JSON.stringify(approved.approvedSummary));

    const sharedResult = await runAction(momoBridgeRegistry, momoScope, "get_approved_summary", {});
    assert.equal(sharedResult.ok, true);
    assert.equal("transactions" in sharedResult.summary, false);
    assert.equal("months" in sharedResult.summary, false);
    assert.equal(sharedResult.summary.averageMonthlyInflow, 2800);

    const lenderBridgeRegistry = new ActionRegistry();
    registerLenderBridgeActions({
      register: (def) => lenderBridgeRegistry.register(lenderScope, def),
    });

    const initialQuote = await runAction(
      lenderBridgeRegistry,
      lenderScope,
      "calculate_loan_offer",
      { summary: sharedResult.summary, requestedAmount: 2000 },
    );
    assert.equal(initialQuote.ok, true);
    assert.equal(initialQuote.decision.approved, true);
    assert.equal(initialQuote.decision.offer.tier, "A");
    assert.equal(initialQuote.decision.offer.weeklyPayment, 270);

    const momoSiteRegistry = new ActionRegistry();
    registerMomoSiteActions(
      { register: (def) => momoSiteRegistry.register(momoScope, def) },
      proofStore,
    );

    const evalOffer = await runAction(momoSiteRegistry, momoScope, "evaluate_borrower_offer", {
      offer: initialQuote.decision.offer,
      maxWeeklyPayment: 200,
    });
    assert.equal(evalOffer.ok, true);
    assert.equal(evalOffer.evaluation.decision, "counter");

    const counterReply = await runAction(
      lenderBridgeRegistry,
      lenderScope,
      "evaluate_counter_offer",
      {
        summary: sharedResult.summary,
        principal: evalOffer.evaluation.proposal.principal,
        termWeeks: evalOffer.evaluation.proposal.termWeeks,
      },
    );
    assert.equal(counterReply.ok, true);
    assert.equal(counterReply.response.status, "accepted");
    assert.equal(counterReply.response.offer.termWeeks, 12);
    assert.equal(counterReply.response.offer.weeklyPayment, 186.67);

    const staleAccept = await runAction(momoSiteRegistry, momoScope, "accept_offer", {
      offer: counterReply.response.offer,
      borrowerAlias: "Sample Trader",
      expectedVersion: 999,
    });
    assert.equal(staleAccept.ok, false);
    assert.match(staleAccept.reason, /Stale state version/);

    const unasked = await runAction(momoSiteRegistry, momoScope, "accept_offer", {
      offer: counterReply.response.offer,
      borrowerAlias: "Sample Trader",
      expectedVersion: proofStore.getState().version,
    });
    assert.equal(unasked.ok, false);
    assert.match(unasked.reason, /Demo Lender has not confirmed/);
    proofStore.recordLenderResult({
      action: "evaluate_counter_offer",
      args: { summary: sharedResult.summary },
      result: counterReply,
    });
    const currentMomoState = await runAction(momoSiteRegistry, momoScope, "get_proof_state", {});
    const accepted = await runAction(momoSiteRegistry, momoScope, "accept_offer", {
      offer: counterReply.response.offer,
      borrowerAlias: "Sample Trader",
      expectedVersion: currentMomoState.version,
    });
    assert.equal(accepted.ok, true);
    assert.equal(accepted.offerLetter.status, "DEMO_OFFER_ONLY");

    const lenderStore = createLenderStore();
    const lenderSiteRegistry = new ActionRegistry();
    registerLenderSiteActions(
      { register: (def) => lenderSiteRegistry.register(lenderScope, def) },
      lenderStore,
    );
    await runAction(lenderSiteRegistry, lenderScope, "calculate_loan_offer", {
      summary: sharedResult.summary,
      requestedAmount: 2000,
    });
    await runAction(lenderSiteRegistry, lenderScope, "evaluate_counter_offer", {
      summary: sharedResult.summary,
      principal: 2000,
      termWeeks: 12,
    });
    const staleLetter = await runAction(lenderSiteRegistry, lenderScope, "issue_offer_letter", {
      offer: counterReply.response.offer,
      borrowerAlias: "Sample Trader",
      expectedVersion: 999,
    });
    assert.equal(staleLetter.ok, false);
    assert.match(staleLetter.reason, /Stale state version/);

    const lenderState = await runAction(lenderSiteRegistry, lenderScope, "get_lender_rules", {});
    const letter = await runAction(lenderSiteRegistry, lenderScope, "issue_offer_letter", {
      offer: counterReply.response.offer,
      borrowerAlias: "Sample Trader",
      expectedVersion: lenderState.version,
    });
    assert.equal(letter.ok, true);
    assert.equal(letter.offerLetter.status, "DEMO_OFFER_ONLY");
  });
});
