#!/usr/bin/env node
// Resume o relatório JSON do Vitest/Jest: testes e tempo por arquivo, e os testes mais lentos.
// Uso: node inventario.mjs <relatorio.json> [quantos-lentos]
import { readFileSync } from "node:fs";
import { relative } from "node:path";

const [file, top = "10"] = process.argv.slice(2);
if (!file) {
  console.error("Uso: node inventario.mjs <relatorio.json> [quantos-lentos]");
  process.exit(2);
}
const report = JSON.parse(readFileSync(file, "utf8"));
const files = report.testResults.map((result) => ({
  name: relative(process.cwd(), result.name).replaceAll("\\", "/"),
  ms: result.endTime - result.startTime,
  tests: result.assertionResults,
}));
const tests = files.flatMap(({ name, tests }) => tests.map((test) => ({ ...test, file: name })));

console.log(`${tests.length} testes em ${files.length} arquivos`);
const count = (status) => tests.filter((test) => test.status === status).length;
console.log(`passaram ${count("passed")}, falharam ${count("failed")}, outros ${tests.length - count("passed") - count("failed")}\n`);
console.log("Por arquivo (testes, ms):");
for (const { name, ms, tests } of files.sort((a, b) => b.ms - a.ms)) {
  console.log(`${String(tests.length).padStart(4)} ${String(Math.round(ms)).padStart(7)}  ${name}`);
}
console.log("\nTestes mais lentos (ms, sem o tempo de beforeAll):");
for (const test of tests.sort((a, b) => (b.duration ?? 0) - (a.duration ?? 0)).slice(0, Number(top))) {
  console.log(`${String(Math.round(test.duration ?? 0)).padStart(7)}  ${test.file} > ${test.fullName}`);
}
