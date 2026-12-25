import { spawnSync } from "node:child_process";
import { cp, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const upstreamBuildScript = path.resolve(
  appDir,
  "..",
  "upstream",
  "skills",
  "agentify-website",
  "scripts",
  "build_network.mjs",
);
const checkOnly = process.argv.includes("--check");

const SITE_LIBS = [
  {
    site: "momo-proof",
    files: [
      "types.js",
      "statement.js",
      "sms.js",
      "merge.js",
      "summary.js",
      "consent.js",
      "lender.js",
      "negotiation.js",
      "resend.js",
      "sample-run.js",
    ],
  },
  {
    site: "demo-lender",
    files: ["types.js", "consent.js", "lender.js", "negotiation.js", "resend.js"],
  },
];

const PDF_LIBRARY = [
  "legacy/build/pdf.min.mjs",
  "legacy/build/pdf.worker.min.mjs",
  "LICENSE",
];

const SITE_NETWORKS = [
  { site: "momo-proof", network: "momo_proof" },
  { site: "demo-lender", network: "demo_lender" },
];

function runOrExit(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    stdio: "inherit",
    shell: process.platform === "win32" && command !== process.execPath,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

if (!checkOnly) {
  const tscBin = path.join(appDir, "node_modules", "typescript", "bin", "tsc");
  runOrExit(process.execPath, [tscBin, "-p", "tsconfig.browser.json"], appDir);
  const pdfTarget = path.join(appDir, "sites", "momo-proof", "vendor", "pdfjs");
  await mkdir(pdfTarget, { recursive: true });
  for (const file of PDF_LIBRARY) {
    await cp(path.join(appDir, "node_modules", "pdfjs-dist", file), path.join(pdfTarget, path.basename(file)));
  }
  const buildLibDir = path.join(appDir, ".build-lib");
  try {
    for (const entry of SITE_LIBS) {
      const targetDir = path.join(appDir, "sites", entry.site, "lib");
      await rm(targetDir, { recursive: true, force: true });
      await mkdir(targetDir, { recursive: true });
      for (const file of entry.files) {
        await cp(path.join(buildLibDir, file), path.join(targetDir, file));
      }
    }
  } finally {
    await rm(buildLibDir, { recursive: true, force: true });
  }
}

for (const entry of SITE_NETWORKS) {
  const siteDir = path.join(appDir, "sites", entry.site);
  const args = [
    upstreamBuildScript,
    path.join(siteDir, `${entry.network}.hocon`),
    "--manifest",
    path.join(siteDir, "agent-manifest.json"),
  ];
  if (checkOnly) {
    args.push("--check");
  }
  runOrExit(process.execPath, args, appDir);
}
