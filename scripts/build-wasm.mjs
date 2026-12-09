// Builds crates/nx-wasm and copies the module where Vite imports it from.
//
//   node scripts/build-wasm.mjs          release build
//   node scripts/build-wasm.mjs --dev    faster, unoptimised
//
// Tries the default Rust toolchain first and falls back to the GNU one, which
// works on Windows machines that have no MSVC linker / Windows SDK installed.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dev = process.argv.includes("--dev");
const profile = dev ? "debug" : "release";
const target = "wasm32-unknown-unknown";

let lastOutput = "";

function build(toolchain) {
  const args = [
    ...(toolchain ? [`+${toolchain}`] : []),
    "build",
    "-p",
    "nx-wasm",
    "--target",
    target,
    ...(dev ? [] : ["--release"]),
  ];
  console.log(`> cargo ${args.join(" ")}`);
  const run = spawnSync("cargo", args, { cwd: root, encoding: "utf8" });
  lastOutput = run.stderr ?? "";
  return run.status === 0;
}

const toolchains = [null, ...(process.platform === "win32" ? ["stable-x86_64-pc-windows-gnu"] : [])];
if (!toolchains.some(build)) {
  console.error(lastOutput);
  console.error(`\nWASM build failed. Make sure the target is installed: rustup target add ${target}`);
  process.exit(1);
}

const from = path.join(root, "target", target, profile, "nx_wasm.wasm");
const outDir = path.join(root, "apps", "desktop", "src", "wasm");
mkdirSync(outDir, { recursive: true });
copyFileSync(from, path.join(outDir, "nx_wasm.wasm"));
console.log(`nx_wasm.wasm: ${(statSync(from).size / 1024).toFixed(0)} KiB (${profile})`);
