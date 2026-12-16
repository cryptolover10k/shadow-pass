/**
 * Copy the public Groth16 proving parameters (wasm + zkey, ~6.8MB) from
 * circuits/artifacts/ into apps/web/public/circuits/ so Next serves them as
 * static assets. They are fetched lazily by snarkjs on the first proof,
 * never bundled into JS. The copies are gitignored; the committed originals
 * live in circuits/artifacts/ (see .gitignore).
 */
import { copyFileSync, mkdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, "../../../circuits/artifacts");
const dst = join(here, "../public/circuits");
mkdirSync(dst, { recursive: true });
for (const name of ["ticket_spend.wasm", "ticket_spend.zkey"]) {
  copyFileSync(join(src, name), join(dst, name));
  console.log(`circuits: ${name} ${(statSync(join(dst, name)).size / 1e6).toFixed(1)}MB -> public/circuits/`);
}
