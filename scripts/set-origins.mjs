import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function parseOriginArg(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx === -1 || !process.argv[idx + 1]) {
    throw new Error(`Missing required argument: ${flag} <origin>`);
  }
  const url = new URL(process.argv[idx + 1]);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`Invalid origin protocol for ${flag}: ${url.protocol}`);
  }
  return url.origin;
}

const momoOrigin = parseOriginArg("--momo");
const lenderOrigin = parseOriginArg("--lender");

if (momoOrigin === lenderOrigin) {
  throw new Error("MoMo Proof and Demo Lender must use two distinct origins.");
}

async function replaceInFile(relPath, replacer) {
  const fullPath = path.join(appDir, relPath);
  const current = await readFile(fullPath, "utf8");
  const next = replacer(current);
  if (next !== current) {
    await writeFile(fullPath, next, "utf8");
  }
}

await replaceInFile("sites/momo-proof/momo_proof.hocon", (text) =>
  text.replace(/https?:\/\/[^\s"']+\/demo_lender/g, `${lenderOrigin}/demo_lender`),
);
await replaceInFile("sites/momo-proof/agent-manifest.json", (text) => {
  const manifest = JSON.parse(text);
  manifest.allowed_peers = [lenderOrigin];
  return `${JSON.stringify(manifest, null, 2)}\n`;
});
await replaceInFile("sites/momo-proof/state.js", (text) =>
  text.replace(/export const DEMO_LENDER_URL = "[^"]+";/, `export const DEMO_LENDER_URL = "${lenderOrigin}/";`),
);
await replaceInFile("sites/momo-proof/index.html", (text) =>
  text.replace(/href="https?:\/\/[^"]+"([^>]*>Demo Lender \(Fictional\)<\/a>)/, `href="${lenderOrigin}/"$1`),
);
await replaceInFile("sites/momo-proof/bridge/bridge-actions.js", (text) =>
  text.replace(/export const CALLERS = \[[^\]]*\];/, `export const CALLERS = ["${lenderOrigin}"];`),
);

await replaceInFile("sites/demo-lender/demo_lender.hocon", (text) =>
  text.replace(/https?:\/\/[^\s"']+\/momo_proof/g, `${momoOrigin}/momo_proof`),
);
await replaceInFile("sites/demo-lender/agent-manifest.json", (text) => {
  const manifest = JSON.parse(text);
  manifest.allowed_peers = [momoOrigin];
  return `${JSON.stringify(manifest, null, 2)}\n`;
});
await replaceInFile("sites/demo-lender/state.js", (text) =>
  text.replace(/export const MOMO_PROOF_URL = "[^"]+";/, `export const MOMO_PROOF_URL = "${momoOrigin}/";`),
);
await replaceInFile("sites/demo-lender/index.html", (text) =>
  text
    .replace(/href="https?:\/\/[^"]+"([^>]*>MoMo Proof<\/a>)/g, `href="${momoOrigin}/"$1`)
    .replace(
      /href="https?:\/\/[^"]+"([^>]*>Open MoMo Proof to approve summary<\/a>)/,
      `href="${momoOrigin}/"$1`,
    ),
);
await replaceInFile("sites/demo-lender/bridge/bridge-actions.js", (text) =>
  text.replace(/export const CALLERS = \[[^\]]*\];/, `export const CALLERS = ["${momoOrigin}"];`),
);

console.log(`Updated origins:\n  MoMo Proof:  ${momoOrigin}\n  Demo Lender: ${lenderOrigin}`);
