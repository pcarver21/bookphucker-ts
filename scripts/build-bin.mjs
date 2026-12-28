// Builds standalone executables. Run with Bun, after `npm run build:web`:
//   bun scripts/build-bin.mjs                        this machine -> dist/bookphucker
//   bun scripts/build-bin.mjs darwin-arm64 ...       each target  -> dist/bookphucker-<target>
//
// patchright reads its package.json and browsers.json from its install folder when it starts. A
// plain `bun build --compile` records that folder's path on the build machine, so the executable
// crashes everywhere else. This puts both files in the bundle instead.
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const entry = process.env.BUILD_ENTRY ?? join(root, "src/index.ts");
const dist = join(root, "dist");
const external = ["chromium-bidi/*", "electron"]; // optional parts of patchright, never used here

const PATCHES = [
  [/packageRoot = \w+\.default\.join\(__dirname, "\.\."\);/, 'packageRoot = require("path").dirname(process.execPath);'],
  [/require\(\w+\.default\.join\(packageRoot, "package\.json"\)\)/, 'require("../package.json")'],
  [/require\(\w+\.default\.join\(packageRoot, "browsers\.json"\)\)/, 'require("../browsers.json")'],
];
let patched = false;

const inlinePatchrightFiles = {
  name: "inline-patchright-files",
  setup(build) {
    build.onLoad({ filter: /patchright-core[\\/]lib[\\/]coreBundle\.js$/ }, async ({ path }) => {
      let contents = await Bun.file(path).text();
      for (const [pattern, replacement] of PATCHES) {
        const found = contents.match(new RegExp(pattern, "g"))?.length ?? 0;
        if (found !== 1) throw new Error(`patchright changed: expected 1 match for ${pattern}, found ${found}`);
        contents = contents.replace(pattern, () => replacement);
      }
      patched = true;
      return { contents, loader: "js" };
    });
  },
};

mkdirSync(dist, { recursive: true });
const result = await Bun.build({
  entrypoints: [entry],
  target: "bun",
  external,
  plugins: [inlinePatchrightFiles],
});
if (!result.success || !patched) {
  for (const log of result.logs) console.error(log);
  throw new Error(patched ? "Bundling failed" : "Bundling failed: patchright was not patched");
}
const bundle = join(dist, "bundle.js");
await Bun.write(bundle, result.outputs[0]);

try {
  const targets = process.argv.slice(2);
  for (const target of targets.length ? targets : [null]) {
    const out = join(dist, target ? `bookphucker-${target}` : "bookphucker") + (target?.startsWith("windows") ? ".exe" : "");
    const { exitCode } = Bun.spawnSync(
      [
        process.execPath, "build", "--compile", ...(target ? [`--target=bun-${target}`] : []),
        ...external.flatMap((e) => ["--external", e]), bundle, "--outfile", out,
      ],
      { stdout: "inherit", stderr: "inherit" },
    );
    if (exitCode !== 0) throw new Error(`Compiling ${target ?? "for this machine"} failed`);
  }
} finally {
  rmSync(bundle, { force: true });
}
