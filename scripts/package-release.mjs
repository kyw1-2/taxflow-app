import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { gzipSync } from "node:zlib";

const ROOT = path.resolve(import.meta.dirname, "..");
const version = JSON.parse(
  readFileSync(path.join(ROOT, "package.json"), "utf8"),
).version;
const releaseDir = path.join(ROOT, "release");
const stagingRoot = path.join(releaseDir, "staging");
const appDir = path.join(stagingRoot, `taxflow-${version}`);
const tarName = `taxflow-${version}-local-server.tar.gz`;
const tarPath = path.join(releaseDir, tarName);
const corpusGzName = `taxflow-${version}-law-corpus.json.gz`;
const corpusGzPath = path.join(releaseDir, corpusGzName);
const qaGzName = `taxflow-${version}-nts-qa.json.gz`;
const qaGzPath = path.join(releaseDir, qaGzName);

function run(command, args, options = {}) {
  execFileSync(command, args, { cwd: ROOT, stdio: "inherit", ...options });
}

function sha256(filePath) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function removeSourceMaps(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) removeSourceMaps(full);
    else if (entry.name.endsWith(".map")) rmSync(full, { force: true });
  }
}

const corpus = JSON.parse(
  readFileSync(path.join(ROOT, "data", "law-corpus.json"), "utf8"),
);
const ntsQa = JSON.parse(
  readFileSync(path.join(ROOT, "data", "nts-qa.json"), "utf8"),
);
rmSync(releaseDir, { recursive: true, force: true });
mkdirSync(appDir, { recursive: true });

console.log("1/5 build web");
run("npm", ["run", "build", "-w", "@taxflow/web"]);

console.log("2/5 bundle API server");
run(path.join(ROOT, "node_modules", ".bin", "esbuild"), [
  "services/api/src/server.ts",
  "--bundle",
  "--platform=node",
  "--format=cjs",
  "--target=node22",
  `--outfile=${path.join(appDir, "server.cjs")}`,
  // 글자 읽기는 실행할 때 파일을 직접 찾아 쓰므로 묶지 않고 폴더째 담는다.
  "--external:tesseract.js",
  "--external:pdfjs-dist",
  "--log-override:empty-import-meta=silent",
  "--log-level=warning",
]);

console.log("3/5 assemble portable package");
cpSync(path.join(ROOT, "apps", "web", "dist"), path.join(appDir, "apps", "web", "dist"), {
  recursive: true,
});
removeSourceMaps(path.join(appDir, "apps", "web", "dist"));
mkdirSync(path.join(appDir, "data"), { recursive: true });
cpSync(
  path.join(ROOT, "data", "law-corpus.json"),
  path.join(appDir, "data", "law-corpus.json"),
);
cpSync(
  path.join(ROOT, "data", "nts-qa.json"),
  path.join(appDir, "data", "nts-qa.json"),
);
for (const folder of ["forms", "fonts"]) {
  cpSync(path.join(ROOT, "data", folder), path.join(appDir, "data", folder), { recursive: true });
}

/** 실행에 필요한 패키지만, 그 안에서도 쓰는 파일만 담는다. */
const KEEP = {
  "pdfjs-dist": /^(package\.json|LICENSE|legacy\/build\/pdf(\.worker)?\.mjs|cmaps\/.*|standard_fonts\/.*)$/,
  // tesseract.js 7은 Node에서 이름에 lstm이 없는 쪽을 불러온다.
  "tesseract.js-core": /^(package\.json|LICENSE|index\.js|tesseract-core(-simd|-relaxedsimd)?\.(js|wasm))$/,
  "tesseract.js": /^(package\.json|LICENSE.*|src\/.*)$/,
  "@tesseract.js-data/kor": /^(package\.json|README\.md|4\.0\.0_best_int\/.*)$/,
  "@tesseract.js-data/eng": /^(package\.json|README\.md|4\.0\.0_best_int\/.*)$/,
};
const SKIP = new Set(["opencollective-postinstall", "idb-keyval"]);
const shipped = new Set();
function ship(name) {
  if (shipped.has(name) || SKIP.has(name)) return;
  shipped.add(name);
  const from = path.join(ROOT, "node_modules", name);
  const keep = KEEP[name];
  cpSync(from, path.join(appDir, "node_modules", name), {
    recursive: true,
    filter: (source) => {
      const inside = path.relative(from, source).split(path.sep).join("/");
      return !inside || statSync(source).isDirectory() || (keep ? keep.test(inside) : !/\.(map|md|ts)$/.test(inside));
    },
  });
  const { dependencies = {} } = JSON.parse(readFileSync(path.join(from, "package.json"), "utf8"));
  Object.keys(dependencies).forEach(ship);
}
["pdfjs-dist", "tesseract.js", "@tesseract.js-data/kor", "@tesseract.js-data/eng"].forEach(ship);
writeFileSync(
  path.join(appDir, "package.json"),
  `${JSON.stringify({ name: "taxflow", version, private: true, engines: { node: ">=22" } }, null, 2)}\n`,
);
cpSync(path.join(ROOT, "README.md"), path.join(appDir, "README.md"));
cpSync(path.join(ROOT, ".env.example"), path.join(appDir, ".env.example"));
cpSync(path.join(ROOT, "docs"), path.join(appDir, "docs"), { recursive: true });
cpSync(
  path.join(ROOT, "docs", "THIRD_PARTY_NOTICES.md"),
  path.join(appDir, "THIRD_PARTY_NOTICES.md"),
);

const startScript = `#!/usr/bin/env bash
set -euo pipefail
APP_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
export TAXFLOW_ROOT="$APP_DIR"
export TAXFLOW_WEB_DIST="$APP_DIR/apps/web/dist"
export TAXFLOW_DATA_DIR="\${TAXFLOW_DATA_DIR:-$APP_DIR/.data}"
export PORT="\${PORT:-8787}"
export HOST="\${HOST:-127.0.0.1}"
echo "TaxFlow $APP_DIR"
echo "Open http://\${HOST}:\${PORT}"
exec node "$APP_DIR/server.cjs"
`;
writeFileSync(path.join(appDir, "start.sh"), startScript, "utf8");
chmodSync(path.join(appDir, "start.sh"), 0o755);
writeFileSync(path.join(appDir, "start.command"), startScript, "utf8");
chmodSync(path.join(appDir, "start.command"), 0o755);

writeFileSync(
  path.join(appDir, "DATA_SOURCES.md"),
  `# Data sources\n\n- Korean law corpus: ${corpus.source}\n- Corpus version: ${corpus.corpusVersion}\n- Synced at: ${corpus.syncedAt}\n- ${corpus.baseLawCount} laws, ${corpus.decreeCount} decrees, ${corpus.ruleCount} rules, ${corpus.articleCount} articles\n- NTS Q&A: ${ntsQa.source}\n- Q&A version: ${ntsQa.qaVersion}\n- Synced at: ${ntsQa.syncedAt}\n- ${ntsQa.documentCount} Q&As selected from ${ntsQa.scannedCount} recent list entries\n- Official forms: law.go.kr annexed forms (data/forms)\n\nTaxFlow prepares numbers and forms. It is not an official filing service or tax advice.\n`,
  "utf8",
);

console.log("4/5 create archives");
run("tar", ["--no-xattrs", "-czf", tarPath, "-C", stagingRoot, `taxflow-${version}`], {
  // 맥이 끼워 넣는 ._ 파일을 뺀다.
  env: { ...process.env, COPYFILE_DISABLE: "1" },
});
const corpusBuffer = readFileSync(path.join(ROOT, "data", "law-corpus.json"));
writeFileSync(corpusGzPath, gzipSync(corpusBuffer, { level: 9 }));
const qaBuffer = readFileSync(path.join(ROOT, "data", "nts-qa.json"));
writeFileSync(qaGzPath, gzipSync(qaBuffer, { level: 9 }));
rmSync(stagingRoot, { recursive: true, force: true });

console.log("5/5 checksums");
const assets = [tarPath, corpusGzPath, qaGzPath];
const lines = assets.map((asset) => `${sha256(asset)}  ${path.basename(asset)}`);
writeFileSync(path.join(releaseDir, "SHA256SUMS.txt"), `${lines.join("\n")}\n`);
for (const asset of assets) {
  console.log(`${path.basename(asset)} ${(statSync(asset).size / 1024 / 1024).toFixed(2)} MB`);
}
console.log(`Release ${version} packaged in ${releaseDir}`);
