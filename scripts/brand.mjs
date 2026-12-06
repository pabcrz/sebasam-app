// Switch the app's icons and short logos between brand sets stored in public/brand/<set>/.
//   node scripts/brand.mjs new      current leaf spring artwork
//   node scripts/brand.mjs legacy   previous icons and logos
// The files that Next.js and the documents read stay at their usual paths; this script copies the chosen set there.
import { copyFileSync, existsSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const targets = {
  "icon-192.png": "public/icon-192.png",
  "icon-512.png": "public/icon-512.png",
  "icon-maskable.png": "public/icon-maskable.png",
  "logo-white-short.png": "public/logo-white-short.png",
  "logo-ink-short.png": "public/logo-ink-short.png",
  "icon-32.png": "src/app/icon.png",
  "apple-icon.png": "src/app/apple-icon.png",
  "favicon.ico": "src/app/favicon.ico", // the legacy set has none: it is removed
};

const set = process.argv[2];
if (!["new", "legacy"].includes(set)) {
  console.error("Usage: node scripts/brand.mjs <new|legacy>");
  process.exit(1);
}

for (const [file, target] of Object.entries(targets)) {
  const from = join(root, "public/brand", set, file);
  const to = join(root, target);
  if (existsSync(from)) copyFileSync(from, to);
  else rmSync(to, { force: true });
}
console.log(`Brand set "${set}" applied.`);
