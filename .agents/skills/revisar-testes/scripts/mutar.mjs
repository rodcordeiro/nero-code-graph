#!/usr/bin/env node
// Planta um defeito por vez em cópias temporárias do repo e diz se os testes o detectam.
// Uso (da raiz do repo): node mutar.mjs <defeitos.json> [--cmd "npx vitest run {tests} --bail=1"]
//                        [--workers 3] [--timeout 60]
// defeitos.json: [{ "file", "find", "replace", "tests"? }]
import { execFileSync, spawn } from "node:child_process";
import {
  cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmdirSync, rmSync,
  symlinkSync, unlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, isAbsolute } from "node:path";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    cmd: { type: "string", default: "npx vitest run {tests} --bail=1" },
    workers: { type: "string", default: "3" },
    timeout: { type: "string", default: "60" },
  },
});
if (positionals.length !== 1) {
  console.error('Uso: node mutar.mjs <defeitos.json> [--cmd "..."] [--workers N] [--timeout s]');
  process.exit(2);
}
const windows = process.platform === "win32";
const repo = realpathSync.native(process.cwd());
const defects = JSON.parse(readFileSync(positionals[0], "utf8"));
const base = mkdtempSync(join(realpathSync.native(tmpdir()), "mutar-"));
const running = new Set();

/** Arquivos do repo: rastreados e novos, sem os ignorados. Fora de um repo Git, tudo menos node_modules. */
function copyRepo(target) {
  let files;
  try {
    files = execFileSync("git", ["ls-files", "-coz", "--exclude-standard"], { cwd: repo, stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 28 })
      .toString().split("\0").filter(Boolean);
  } catch {
    cpSync(repo, target, { recursive: true, filter: (path) => !/[\\/](node_modules|\.git)$/.test(path) });
  }
  for (const file of new Set(files ?? [])) {
    if (!existsSync(join(repo, file))) continue; // apagado, ainda sem commit
    mkdirSync(dirname(join(target, file)), { recursive: true });
    cpSync(join(repo, file), join(target, file), { recursive: true });
  }
  mkdirSync(target, { recursive: true });
  if (existsSync(join(repo, "node_modules"))) symlinkSync(join(repo, "node_modules"), join(target, "node_modules"), "junction");
}

/** Remove a cópia. O link sai primeiro, para nunca apagar o node_modules de verdade. */
function removeCopy(target) {
  const link = join(target, "node_modules");
  if (lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) (windows ? rmdirSync : unlinkSync)(link);
  rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

function killTree(child) {
  try {
    if (windows) execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else process.kill(-child.pid, "SIGKILL");
  } catch { /* já terminou */ }
}

function runTests(cwd, tests = "") {
  return new Promise((resolve) => {
    const child = spawn(values.cmd.replaceAll("{tests}", tests), { cwd, shell: true, detached: !windows });
    running.add(child);
    let output = "", timedOut = false;
    child.stdout.on("data", (data) => (output += data));
    child.stderr.on("data", (data) => (output += data));
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, Number(values.timeout) * 1000);
    child.on("close", (code) => { clearTimeout(timer); running.delete(child); resolve({ code, timedOut, output }); });
  });
}

/** Primeira linha que nomeia a falha, nos formatos do Vitest/Jest, node --test e dotnet test. */
const failure = (output) =>
  output.replace(/\x1b\[[\d;]*m/g, "").match(/^\s*(?:FAIL|✖|not ok|Failed)\s+(?!failing tests).+$/m)?.[0].trim().slice(0, 140) ?? "";

async function tryDefect(dir, { file, find, replace, tests }) {
  const path = join(dir, file ?? "");
  const inside = relative(dir, path);
  if (!file || inside.startsWith("..") || isAbsolute(inside) || inside.startsWith("node_modules") || !existsSync(path)) {
    return ["inválido", "arquivo não encontrado na cópia"];
  }
  const original = readFileSync(path, "utf8"), text = original.replaceAll("\r\n", "\n");
  const count = find ? text.split(find).length - 1 : 0;
  if (count !== 1) return ["inválido", `"find" ocorre ${count} vezes`];
  writeFileSync(path, text.replace(find, () => replace ?? ""));
  try {
    const { code, timedOut, output } = await runTests(dir, tests);
    return timedOut ? ["tempo-esgotado", ""] : code === 0 ? ["SOBREVIVEU", ""] : ["detectado", failure(output)];
  } finally {
    writeFileSync(path, original);
  }
}

const dirs = [];
function cleanup() {
  for (const child of running) killTree(child);
  for (const dir of dirs) removeCopy(dir);
  rmSync(base, { recursive: true, force: true });
}
process.on("SIGINT", () => { cleanup(); process.exit(130); });

const started = Date.now();
try {
  const workers = Math.max(1, Math.min(Number(values.workers), defects.length));
  for (let i = 0; i < workers; i++) {
    dirs.push(join(base, `w${i}`));
    copyRepo(dirs[i]);
  }
  // Sem isto, um teste que já falha faria todo defeito parecer detectado.
  const broken = [];
  const groups = [...new Set(defects.map((defect) => defect.tests ?? ""))];
  await Promise.all(dirs.map(async (dir) => {
    for (let tests; (tests = groups.shift()) !== undefined;) {
      const { code, timedOut, output } = await runTests(dir, tests);
      if (code !== 0 || timedOut) broken.push(`${tests || "(suíte inteira)"}: ${timedOut ? "tempo esgotado" : failure(output) || output.trim().slice(-300)}`);
    }
  }));
  if (broken.length) {
    console.error(`Os testes não passam com o código intacto; nenhum defeito foi plantado:\n- ${broken.join("\n- ")}`);
    process.exitCode = 2;
  } else {
    const queue = defects.map((defect, index) => ({ defect, index })), results = [];
    await Promise.all(dirs.map(async (dir) => {
      for (let job; (job = queue.shift());) results[job.index] = await tryDefect(dir, job.defect);
    }));
    results.forEach(([status, detail], i) =>
      console.log(`${i + 1}. ${status} | ${defects[i].file} | ${String(defects[i].find).replace(/\s+/g, " ").slice(0, 80)}${detail ? ` | ${detail}` : ""}`));
    const valid = results.filter(([status]) => status !== "inválido").length;
    console.log(`\n${results.filter(([status]) => status === "detectado").length} de ${valid} defeitos válidos detectados em ${Math.round((Date.now() - started) / 1000)} s`);
    if (results.some(([status]) => status !== "detectado")) process.exitCode = 1;
  }
} finally {
  cleanup();
}
