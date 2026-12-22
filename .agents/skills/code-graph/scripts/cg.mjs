#!/usr/bin/env node
/**
 * Read-only queries over a code-graph GraphDocument (.nero-code-graph/graph.json).
 * Zero dependencies; Node >= 18. Usage: node cg.mjs <command> [args] [--graph <path>].
 * Run without arguments for help.
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";

const HELP = `cg.mjs — consultas somente leitura no grafo de código

  status                              metadados, freshness (git HEAD) e qualidade
  find <texto> [--kind k]             nós cujo id ou nome contém o texto
  node <id>                           detalhe de um nó
  neighbors <id> [--dir in|out|both]  arestas de 1 salto (padrão: both)
  path <origem> <destino>             menor caminho dirigido (BFS)
  impact <id> [--depth N]             quem alcança <id> por arestas de entrada (padrão: 3 saltos,
                                      relações calls,dispatches)

Filtros (neighbors, path, impact):
  --rel calls,imports,...             tipos de aresta
  --prov EXTRACTED,INFERRED,...       proveniência
  --tests production|test|both        código de teste (padrão: both)
Opções gerais:
  --graph <arquivo>                   padrão: procura .nero-code-graph/graph.json subindo do cwd
  --limit N                           máximo de linhas (padrão: 200)`;

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) flags[a.slice(2)] = argv[i + 1]?.startsWith("--") ? "true" : argv[++i] ?? "true";
    else positional.push(a);
  }
  return { positional, flags };
}

function findGraph(explicit) {
  if (explicit) return resolve(explicit);
  let dir = process.cwd();
  for (;;) {
    const candidate = join(dir, ".nero-code-graph", "graph.json");
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

const list = (v) => (v ? String(v).split(",").map((s) => s.trim()).filter(Boolean) : null);
const loc = (l) => (l ? `${l.file}:${l.line}` : "?");

function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const [cmd, ...args] = positional;
  if (!cmd || cmd === "help") return console.log(HELP);

  const graphPath = findGraph(flags.graph);
  if (!graphPath || !existsSync(graphPath)) {
    console.error("graph_not_found: nenhum .nero-code-graph/graph.json a partir do cwd (use --graph)");
    process.exit(2);
  }
  const doc = JSON.parse(readFileSync(graphPath, "utf8"));
  const nodes = new Map(doc.nodes.map((n) => [n.id, n]));
  const limit = Number(flags.limit ?? 200);
  const rel = list(flags.rel);
  const prov = list(flags.prov);
  const tests = flags.tests ?? "both";

  const isTest = (id) => nodes.get(id)?.testCode === true;
  const passTests = (id) => tests === "both" || (tests === "test" ? isTest(id) : !isTest(id));
  const passEdge = (e) =>
    (!rel || rel.includes(e.kind)) && (!prov || prov.includes(e.provenance)) && passTests(e.from) && passTests(e.to);

  const requireNode = (id) => {
    if (!nodes.has(id)) {
      console.error(`node_not_found: ${id} (use: find <parte do nome>)`);
      process.exit(3);
    }
  };
  const print = (lines) => {
    lines.slice(0, limit).forEach((l) => console.log(l));
    if (lines.length > limit) console.log(`… ${lines.length - limit} a mais (--limit)`);
    if (lines.length === 0) console.log("(nenhum resultado)");
  };

  switch (cmd) {
    case "status": {
      let head = null;
      try {
        head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dirname(dirname(graphPath)), encoding: "utf8" }).trim();
      } catch {}
      const { nodes: _n, edges: _e, stats, ...meta } = doc;
      const byKind = (arr) => arr.reduce((acc, x) => ((acc[x.kind] = (acc[x.kind] ?? 0) + 1), acc), {});
      const byProv = doc.edges.reduce((acc, e) => ((acc[e.provenance] = (acc[e.provenance] ?? 0) + 1), acc), {});
      const out = {
        graph: graphPath,
        ...meta,
        gitHead: head,
        commitMatchesHead: head && meta.gitCommit ? head === meta.gitCommit : "desconhecido",
        nodesByKind: byKind(doc.nodes),
        edgesByKind: byKind(doc.edges),
        edgesByProvenance: byProv,
        stats,
      };
      return console.log(JSON.stringify(out, null, 2));
    }
    case "find": {
      const q = (args[0] ?? "").toLowerCase();
      const kind = flags.kind;
      return print(
        doc.nodes
          .filter((n) => (!kind || n.kind === kind) && (n.id.toLowerCase().includes(q) || n.name.toLowerCase().includes(q)))
          .map((n) => `${n.id}  (${loc(n.location)})${n.testCode ? " [test]" : ""}`),
      );
    }
    case "node": {
      requireNode(args[0]);
      return console.log(JSON.stringify(nodes.get(args[0]), null, 2));
    }
    case "neighbors": {
      const id = args[0];
      requireNode(id);
      const dir = flags.dir ?? "both";
      const lines = [];
      for (const e of doc.edges) {
        if (!passEdge(e)) continue;
        if ((dir === "out" || dir === "both") && e.from === id)
          lines.push(`-> ${e.kind} [${e.provenance}] ${e.to}  @${loc(e.evidence)}`);
        if ((dir === "in" || dir === "both") && e.to === id)
          lines.push(`<- ${e.kind} [${e.provenance}] ${e.from}  @${loc(e.evidence)}`);
      }
      return print(lines);
    }
    case "path": {
      const [from, to] = args;
      requireNode(from);
      requireNode(to);
      const out = new Map();
      for (const e of doc.edges) if (passEdge(e)) (out.get(e.from) ?? out.set(e.from, []).get(e.from)).push(e);
      const prev = new Map([[from, null]]);
      const queue = [from];
      while (queue.length && !prev.has(to)) {
        const cur = queue.shift();
        for (const e of out.get(cur) ?? []) if (!prev.has(e.to)) (prev.set(e.to, e), queue.push(e.to));
      }
      if (!prev.has(to)) return console.log("path_not_found (tente sem --prov/--rel, ou o caminho inverso)");
      const hops = [];
      for (let e = prev.get(to); e; e = prev.get(e.from)) hops.unshift(e);
      return print(hops.map((e) => `${e.from} -${e.kind} [${e.provenance}]-> ${e.to}  @${loc(e.evidence)}`));
    }
    case "impact": {
      const id = args[0];
      requireNode(id);
      const depth = Number(flags.depth ?? 3);
      const rels = rel ?? ["calls", "dispatches"];
      const incoming = new Map();
      for (const e of doc.edges)
        if (rels.includes(e.kind) && (!prov || prov.includes(e.provenance)) && passTests(e.from))
          (incoming.get(e.to) ?? incoming.set(e.to, []).get(e.to)).push(e);
      const seen = new Map([[id, 0]]);
      const lines = [];
      let frontier = [id];
      for (let d = 1; d <= depth && frontier.length; d++) {
        const next = [];
        for (const cur of frontier)
          for (const e of incoming.get(cur) ?? []) {
            if (seen.has(e.from)) continue;
            seen.set(e.from, d);
            next.push(e.from);
            lines.push(`${d} ${e.from} -${e.kind} [${e.provenance}]-> ${cur}  @${loc(e.evidence)}`);
          }
        frontier = next;
      }
      return print(lines);
    }
    default:
      console.error(`comando desconhecido: ${cmd}\n\n${HELP}`);
      process.exit(1);
  }
}

main();
