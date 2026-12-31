// Builds the Rust crates in rust/ to WebAssembly and copies the modules to
// public/wasm/, where the app loads them. The built .wasm files are
// committed, so `npm run dev` and `npm run build` work without Rust; run
// this (`npm run build:wasm`) after changing anything under rust/.
//
// Needs Rust with the wasm32 target: rustup target add wasm32-unknown-unknown
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const root = process.cwd();
const rust = join(root, "rust");
execFileSync("cargo", ["build", "--release", "--target", "wasm32-unknown-unknown"], { cwd: rust, stdio: "inherit" });

const out = join(root, "public", "wasm");
mkdirSync(out, { recursive: true });
for (const name of ["sign_pixels", "sign_pdf"]) {
  copyFileSync(join(rust, "target", "wasm32-unknown-unknown", "release", `${name}.wasm`), join(out, `${name}.wasm`));
}
console.log("Copied WebAssembly modules to public/wasm/");

// The modules contain code from these crates, whose licenses ask for their
// notices to be passed on with it.
const meta = JSON.parse(execFileSync(
  "cargo",
  ["metadata", "--format-version", "1", "--locked", "--filter-platform", "wasm32-unknown-unknown"],
  { cwd: rust, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
));
const packages = new Map(meta.packages.map(p => [p.id, p]));
const nodes = new Map(meta.resolve.nodes.map(n => [n.id, n]));
const linked = new Set();
const visit = id => {
  if (linked.has(id)) return;
  linked.add(id);
  for (const dep of nodes.get(id).deps) {
    if (dep.dep_kinds.some(k => k.kind === null)) visit(dep.pkg);
  }
};
meta.workspace_members.forEach(visit);

const notices = [...linked]
  .map(id => packages.get(id))
  .filter(p => p.source)
  .sort((a, b) => (a.name < b.name ? -1 : 1))
  .map(p => {
    const dir = dirname(p.manifest_path);
    const texts = readdirSync(dir)
      .filter(f => /^(licen[cs]e|copying|copyright|notice)/i.test(f))
      .sort()
      .flatMap(f => {
        try {
          return [`--- ${f} ---\n\n${readFileSync(join(dir, f), "utf8").replace(/\r\n/g, "\n").trim()}\n`];
        } catch {
          return []; // a folder of license files; the expression above still names them
        }
      });
    return `${"=".repeat(78)}\n${p.name} ${p.version} (${p.license})\n${p.repository ?? ""}\n\n${texts.join("\n")}`;
  });
writeFileSync(
  join(out, "THIRD-PARTY-LICENSES.txt"),
  `The WebAssembly modules in this folder contain code from these Rust crates.\n\n${notices.join("\n")}`,
);
console.log(`Wrote the licenses of ${notices.length} crates`);
