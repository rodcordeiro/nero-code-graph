import { makeNodeId } from "../../contracts/node-id.js";
import {
  SAMPLE_LIMIT,
  type GraphEdge,
  type GraphNode,
  type SampledCount,
  type UnparsedSqlReason,
} from "../../contracts/types.js";

/**
 * Dapper command methods recognized by default (spec 004, "SQL do Dapper"): the `Query*` / `Execute*`
 * families by prefix. `new CommandDefinition(...)` is always recognized. Extra local wrappers come from
 * the `dapperCommandMethods` extractor option.
 */
export const DEFAULT_DAPPER_COMMAND_PREFIXES: readonly string[] = ["Query", "Execute"];

/** Minimal view of a C# source the SQL scan needs (masked/raw aligned char by char). */
export type DapperSource = {
  path: string;
  /** Source with literals and comments blanked (`maskLiterals`). */
  text: string;
  raw: string;
  classes: Array<{ name: string; bodyStart: number; bodyEnd: number }>;
  methods: Array<{ id: string; owner: { name: string; bodyStart: number; bodyEnd: number }; bodyStart: number; bodyEnd: number }>;
};

/**
 * Properties of a local type keyed by lower-case name (value: property node id), or null when
 * `typeName` does not resolve to a single local type from the source at `sourcePath`.
 */
export type ProjectedProperties = (sourcePath: string, typeName: string) => ReadonlyMap<string, string> | null;

/** Data nodes, `reads`/`writes` edges and `unparsedSql` counts found in Dapper SQL. */
export type DapperSqlResult = {
  nodes: GraphNode[];
  edges: GraphEdge[];
  unparsedSql: Record<UnparsedSqlReason, SampledCount>;
};

type Access = "reads" | "writes";
type TableRef = { name: string; owner?: string; access: Access };
type ColumnRef = { table: string; column: string; access: Access };
/** A column projected under an alias in a SELECT list (`v.COL Alias`, `v.COL AS Alias`). */
type Projection = { table: string; column: string; alias: string };
type Parsed = { ok: true; tables: TableRef[]; columns: ColumnRef[]; projections: Projection[] } | { ok: false; reason: Exclude<UnparsedSqlReason, "dynamic"> };
/** SQL text of a command argument: static text, built at run time, or not recognizably SQL. */
type SqlText = { kind: "static"; sql: string } | { kind: "dynamic" } | { kind: "unknown" };

/**
 * Find the SQL passed to Dapper (and to configured local wrappers) in method bodies and turn it into
 * `table`/`column` nodes plus `reads`/`writes` edges from the calling method, always `INFERRED`.
 * SQL built at run time (concatenation with non-literals, interpolation, `StringBuilder`) yields no edge
 * and is counted as `dynamic`; text that does not start with DML is `unsupportedStatement`; text the
 * tolerant parser cannot close is `parseError`.
 *
 * Pure function: same input, same output; no I/O.
 *
 * @param sources C# sources with their classes and methods (method ids already built).
 * @param commandMethods extra method names treated as SQL commands (local wrappers), besides the
 *   `Query*`/`Execute*` families and `CommandDefinition`.
 * @param projectedProperties properties of the local type named `typeName` as seen from the source at
 *   `sourcePath`, keyed by lower-case name (value: property node id); null when the type is not one
 *   unique local type. Used for the `maps_to` column → property of aliased SELECT columns (`Query<T>`).
 * @returns nodes, edges and the `unparsedSql` block (every reason present, with up to `SAMPLE_LIMIT` method ids).
 */
export function extractDapperSql(sources: DapperSource[], commandMethods: readonly string[] = [],
  projectedProperties: ProjectedProperties = () => null): DapperSqlResult {
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();
  const unparsed: Record<UnparsedSqlReason, { count: number; ids: Set<string> }> = {
    dynamic: { count: 0, ids: new Set() }, unsupportedStatement: { count: 0, ids: new Set() }, parseError: { count: 0, ids: new Set() },
  };
  const extra = new Set(commandMethods);
  const isCommand = (name: string) => extra.has(name) || DEFAULT_DAPPER_COMMAND_PREFIXES.some(prefix => name.startsWith(prefix));
  const callRe = /(\.\s*)?\b([A-Za-z_]\w*)\s*(?:<([^;{}()]*)>)?\s*\(/g;
  for (const source of sources) {
    for (const method of source.methods) {
      const body = source.text.slice(method.bodyStart, method.bodyEnd);
      for (const m of body.matchAll(callRe)) {
        const name = m[2];
        const at = method.bodyStart + m.index;
        const commandDefinition = name === "CommandDefinition" && /\bnew\s+(?:Dapper\s*\.\s*)?$/.test(source.text.slice(Math.max(0, at - 30), at));
        if (!commandDefinition && (!isCommand(name) || !(m[1] || bareCall(source.text, at)))) continue;
        const open = at + m[0].length - 1;
        const close = matching(source.text, open);
        if (close < 0) continue;
        const arg = commandArgument(source, open, close);
        if (!arg || /^new\s+(?:Dapper\s*\.\s*)?CommandDefinition\b/.test(arg.masked.trim())) continue;
        const text = sqlText(source, method, arg.from, arg.to, sources);
        if (text.kind === "unknown") continue;
        const count = (reason: UnparsedSqlReason) => {
          unparsed[reason].count++;
          unparsed[reason].ids.add(method.id);
        };
        if (text.kind === "dynamic") {
          count("dynamic");
          continue;
        }
        const parsed = parseSql(text.sql);
        if (!parsed.ok) {
          count(parsed.reason);
          continue;
        }
        const evidence = { file: source.path, line: lineAt(source.text, at) };
        // Spec 004 slice 6: `Query<T>` (or `Query<T>(new CommandDefinition(...))`) projects aliases onto T.
        const projected = (commandDefinition ? enclosingTypeArgument(source.text, at) : m[3])?.trim();
        const targets = projected && /^[A-Za-z_][\w.]*$/.test(projected) && parsed.projections.length
          ? projectedProperties(source.path, projected) : null;
        for (const projection of targets ? parsed.projections : []) {
          const property = targets!.get(projection.alias.toLowerCase());
          if (!property) continue;
          const from = makeNodeId({ kind: "column", symbol: `${projection.table}.${projection.column}` });
          const edge: GraphEdge = { from, to: property, kind: "maps_to", provenance: "INFERRED", evidence };
          edges.set(JSON.stringify(edge), edge);
        }
        for (const table of parsed.tables) {
          const id = makeNodeId({ kind: "table", symbol: table.name });
          const node: GraphNode = nodes.get(id) ?? { id, kind: "table", name: table.name.toUpperCase(), location: evidence,
            ...(/^VW_/i.test(table.name) ? { objectType: "view" as const } : {}) };
          if (table.owner && !node.owner) node.owner = table.owner;
          nodes.set(id, node);
          const edge: GraphEdge = { from: method.id, to: id, kind: table.access, provenance: "INFERRED", evidence };
          edges.set(JSON.stringify(edge), edge);
        }
        for (const column of parsed.columns) {
          const tableId = makeNodeId({ kind: "table", symbol: column.table });
          const id = makeNodeId({ kind: "column", symbol: `${column.table}.${column.column}` });
          if (!nodes.has(id)) {
            nodes.set(id, { id, kind: "column", name: column.column.toUpperCase(), location: evidence });
            const contains: GraphEdge = { from: tableId, to: id, kind: "contains", provenance: "INFERRED", evidence };
            edges.set(JSON.stringify(contains), contains);
          }
          const edge: GraphEdge = { from: method.id, to: id, kind: column.access, provenance: "INFERRED", evidence };
          edges.set(JSON.stringify(edge), edge);
        }
      }
    }
  }
  const sampled = ({ count, ids }: { count: number; ids: Set<string> }): SampledCount =>
    ({ count, sampleIds: [...ids].sort().slice(0, SAMPLE_LIMIT) });
  return { nodes: [...nodes.values()], edges: [...edges.values()],
    unparsedSql: { dynamic: sampled(unparsed.dynamic), unsupportedStatement: sampled(unparsed.unsupportedStatement),
      parseError: sampled(unparsed.parseError) } };
}

/** 1-based line of `offset` in `text`. */
export function lineAt(text: string, offset: number): number {
  let line = 1;
  for (let k = 0; k < offset; k++) if (text[k] === "\n") line++;
  return line;
}

/** Index of the delimiter closing `text[open]` (masked text), or -1. */
export function matching(text: string, open: number, o = "(", c = ")"): number {
  let depth = 0;
  for (let k = open; k < text.length; k++) {
    if (text[k] === o) depth++;
    else if (text[k] === c && --depth === 0) return k;
  }
  return -1;
}

/** Single type argument of the call whose first argument starts with the `new CommandDefinition` at `at`. */
function enclosingTypeArgument(text: string, at: number): string | undefined {
  return text.slice(Math.max(0, at - 200), at)
    .match(/\b[A-Za-z_]\w*\s*<\s*([A-Za-z_][\w.]*)\s*>\s*\(\s*(?:[A-Za-z_]\w*\s*:\s*)?new\s+(?:Dapper\s*\.\s*)?$/)?.[1];
}

/** Whether an unqualified name at `at` is an invocation (not a declaration such as `Task<int> Query(`). */
function bareCall(text: string, at: number): boolean {
  const before = text.slice(0, at).trimEnd();
  return /[=(,;{}?:]$/.test(before) || /(?:^|\W)(?:return|await)$/.test(before);
}

/** Top-level argument spans of `(open, close)` in masked text. */
export function argumentSpans(text: string, open: number, close: number): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  let depth = 0;
  let start = open + 1;
  for (let k = open + 1; k < close; k++) {
    const ch = text[k];
    if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) depth--;
    else if (ch === "<" && /\w\s*$/.test(text.slice(start, k)) && text.indexOf(">", k) < close) {
      // Generic argument list inside an argument (`new List<int, string>()`): skip to `>`.
      const end = text.indexOf(">", k);
      if (!text.slice(k, end).includes("(")) k = end;
    } else if (ch === "," && depth === 0) {
      spans.push([start, k]);
      start = k + 1;
    }
  }
  spans.push([start, close]);
  return spans;
}

/** The command-text argument: the one named `sql`/`commandText`, else the first positional one. */
function commandArgument(source: DapperSource, open: number, close: number): { from: number; to: number; masked: string } | null {
  const spans = argumentSpans(source.text, open, close)
    .filter(([a, b]) => source.raw.slice(a, b).trim() !== "");
  const named = /^\s*([A-Za-z_]\w*)\s*:(?!:)/;
  const pick = spans.find(([a, b]) => /^(?:sql|commandText)$/.test(source.text.slice(a, b).match(named)?.[1] ?? ""))
    ?? spans.find(([a, b]) => !named.test(source.text.slice(a, b)));
  if (!pick) return null;
  let [from, to] = pick;
  const label = source.text.slice(from, to).match(named);
  if (label) from += label[0].length;
  return { from, to, masked: source.text.slice(from, to) };
}

/** Top-level `+` operands of a masked expression span. */
function operands(text: string, from: number, to: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let depth = 0;
  let start = from;
  for (let k = from; k < to; k++) {
    const ch = text[k];
    if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) depth--;
    else if (ch === "+" && depth === 0) {
      out.push([start, k]);
      start = k + 1;
    }
  }
  out.push([start, to]);
  return out;
}

/** Decoded content of a non-interpolated C# string literal (raw text of the whole literal), else null. */
export function literalValue(raw: string): string | null {
  const t = raw.trim();
  if (/^"{3,}/.test(t)) {
    const quotes = t.match(/^"+/)![0].length;
    return t.slice(quotes, t.length - quotes);
  }
  if (t.startsWith('@"') && t.endsWith('"')) return t.slice(2, -1).replace(/""/g, '"');
  if (t.startsWith('"') && t.endsWith('"') && t.length >= 2) {
    return t.slice(1, -1).replace(/\\(.)/g, (_, c: string) => ({ n: "\n", r: "\r", t: "\t" } as Record<string, string>)[c] ?? c);
  }
  return null;
}

const isInterpolated = (raw: string) => /^(?:\$+@?|@\$+)"/.test(raw.trim());

/**
 * SQL text of the expression `[from, to)`: literals (and concatenations of literals only) are static;
 * interpolation, `StringBuilder`/`.ToString()` and concatenation with anything else are dynamic;
 * identifiers resolve through local variables, local `const` and `const`/`static readonly` fields.
 */
function sqlText(source: DapperSource, method: DapperSource["methods"][number], from: number, to: number,
  sources: DapperSource[], depth = 0): SqlText {
  const parts = operands(source.text, from, to);
  const texts = parts.map(([a, b]) => operandText(source, method, a, b, sources, depth));
  if (texts.length === 1) return texts[0];
  if (texts.every(t => t.kind === "static")) return { kind: "static", sql: texts.map(t => (t as { sql: string }).sql).join("") };
  // Concatenation where a literal or SQL-ish part is visible: built at run time.
  return texts.some(t => t.kind !== "unknown") ? { kind: "dynamic" } : { kind: "unknown" };
}

function operandText(source: DapperSource, method: DapperSource["methods"][number], from: number, to: number,
  sources: DapperSource[], depth: number): SqlText {
  const raw = source.raw.slice(from, to).trim();
  const masked = source.text.slice(from, to).trim();
  if (isInterpolated(raw)) return { kind: "dynamic" };
  const literal = literalValue(raw);
  if (literal !== null) return { kind: "static", sql: literal };
  if (/\.\s*ToString\s*\(\s*\)$/.test(masked) || /\bnew\s+(?:System\.Text\.)?StringBuilder\b/.test(masked)) return { kind: "dynamic" };
  if (depth > 5) return { kind: "unknown" };
  const ref = masked.match(/^(?:this\s*\.\s*)?(?:([A-Za-z_]\w*)\s*\.\s*)?([A-Za-z_]\w*)$/);
  if (!ref) return { kind: "unknown" };
  const [, qualifier, name] = ref;
  if (!qualifier && !/^this\b/.test(masked)) {
    const local = localDefinition(source, method, name, from);
    if (local) return local.reassigned ? { kind: "dynamic" } : sqlText(source, method, local.from, local.to, sources, depth + 1);
  }
  const owners = qualifier
    ? sources.flatMap(s => s.classes.filter(c => c.name === qualifier).map(c => ({ s, c })))
    : [{ s: source, c: method.owner }];
  for (const { s, c } of owners) {
    const field = constantField(s, c, name);
    if (field) return sqlText(s, method, field.from, field.to, sources, depth + 1);
  }
  return { kind: "unknown" };
}

/** Initializer of a local (`var`/`string`/`const string`) declared before `use` in the method body. */
function localDefinition(source: DapperSource, method: DapperSource["methods"][number], name: string, use: number):
  { from: number; to: number; reassigned: boolean } | null {
  const body = source.text.slice(method.bodyStart, use);
  const re = new RegExp(String.raw`\b(?:const\s+)?(?:var|string|String)\s+${name}\s*=(?!=)`, "g");
  let last: RegExpMatchArray | null = null;
  for (const m of body.matchAll(re)) last = m;
  if (!last) return null;
  const from = method.bodyStart + last.index! + last[0].length;
  const to = source.text.indexOf(";", from);
  if (to < 0 || to > use) return null;
  const between = source.text.slice(to, use);
  const reassigned = new RegExp(String.raw`(?<![\w.])${name}\s*(?:\+=|=(?!=))|(?<![\w.])${name}\s*\.\s*(?:Append|Insert|Replace)`).test(between);
  return { from, to, reassigned };
}

/** Initializer of a `const string` / `static readonly string` field of `cls`. */
export function constantField(source: Pick<DapperSource, "text">, cls: { bodyStart: number; bodyEnd: number }, name: string): { from: number; to: number } | null {
  const body = source.text.slice(cls.bodyStart, cls.bodyEnd);
  const re = new RegExp(String.raw`\b(?:const|static\s+readonly|readonly\s+static)\s+(?:string|String)\s+${name}\s*=(?!=)`);
  const m = body.match(re);
  if (!m) return null;
  const from = cls.bodyStart + m.index! + m[0].length;
  const to = source.text.indexOf(";", from);
  return to < 0 ? null : { from, to };
}

// ---------------------------------------------------------------------------------------------
// Tolerant SQL identifier parser.

const KEYWORDS = new Set(("select from where join inner left right full outer cross on and or not in is null as set values " +
  "into update delete insert merge using when matched then else end case group by order having union all distinct top " +
  "limit offset fetch next rows row only exists between like asc desc with output returning nolock apply lateral " +
  "intersect except minus over partition true false sysdate systimestamp rownum current_date current_timestamp user " +
  "dual default nulls first last escape any some for").split(" "));
const DML = new Set(["select", "insert", "update", "delete", "merge", "with"]);

type Token = { text: string; kind: "word" | "param" | "number" | "punct" };

/**
 * Tokens of a SQL text without comments, string literals and identifier quotes; null when a comment,
 * string or quoted identifier is not closed.
 */
function tokenize(sql: string): Token[] | null {
  const tokens: Token[] = [];
  let k = 0;
  const n = sql.length;
  while (k < n) {
    const ch = sql[k];
    if (/\s/.test(ch)) { k++; continue; }
    if (ch === "-" && sql[k + 1] === "-") { while (k < n && sql[k] !== "\n") k++; continue; }
    if (ch === "/" && sql[k + 1] === "*") {
      const end = sql.indexOf("*/", k + 2);
      if (end < 0) return null;
      k = end + 2;
      continue;
    }
    if (ch === "'") {
      k++;
      for (;;) {
        if (k >= n) return null;
        if (sql[k] === "'" && sql[k + 1] === "'") { k += 2; continue; }
        if (sql[k] === "'") { k++; break; }
        k++;
      }
      tokens.push({ text: "''", kind: "number" });
      continue;
    }
    if (ch === "[" || ch === '"' || ch === "`") {
      const closer = ch === "[" ? "]" : ch;
      const end = sql.indexOf(closer, k + 1);
      if (end < 0) return null;
      pushWord(tokens, sql.slice(k + 1, end));
      k = end + 1;
      continue;
    }
    if ((ch === "@" || ch === ":" || ch === "?") && /[\w]/.test(sql[k + 1] ?? "")) {
      let e = k + 1;
      while (e < n && /\w/.test(sql[e])) e++;
      tokens.push({ text: sql.slice(k, e), kind: "param" });
      k = e;
      continue;
    }
    if (/\d/.test(ch)) {
      let e = k;
      while (e < n && /[\d.]/.test(sql[e])) e++;
      tokens.push({ text: sql.slice(k, e), kind: "number" });
      k = e;
      continue;
    }
    if (/[A-Za-z_#$]/.test(ch)) {
      let e = k;
      while (e < n && /[\w#$]/.test(sql[e])) e++;
      pushWord(tokens, sql.slice(k, e));
      k = e;
      continue;
    }
    tokens.push({ text: ch, kind: "punct" });
    k++;
  }
  return tokens;
}

/** Push a word, joining it to a previous `word .` into one qualified name (`OWNER.TABELA`, `a.COL`). */
function pushWord(tokens: Token[], word: string): void {
  const dot = tokens.at(-1);
  const before = tokens.at(-2);
  if (dot?.text === "." && before?.kind === "word" && !KEYWORDS.has(before.text.toLowerCase())) {
    tokens.splice(-2, 2, { text: `${before.text}.${word}`, kind: "word" });
  } else tokens.push({ text: word, kind: "word" });
}

const isKeyword = (t: Token | undefined, word?: string) =>
  t?.kind === "word" && (word ? t.text.toLowerCase() === word : KEYWORDS.has(t.text.toLowerCase()));
const isName = (t: Token | undefined) => t?.kind === "word" && !KEYWORDS.has(t.text.toLowerCase());

/** Parse one SQL text into the tables and columns it reads and writes (identifiers only). */
function parseSql(sql: string): Parsed {
  const tokens = tokenize(sql);
  if (!tokens) return { ok: false, reason: "parseError" };
  let depth = 0;
  for (const t of tokens) {
    if (t.text === "(") depth++;
    else if (t.text === ")" && --depth < 0) return { ok: false, reason: "parseError" };
  }
  if (depth !== 0) return { ok: false, reason: "parseError" };
  const statements: Token[][] = [[]];
  for (const t of tokens) {
    if (t.text === ";") statements.push([]);
    else statements.at(-1)!.push(t);
  }
  const tables: TableRef[] = [];
  const columns: ColumnRef[] = [];
  const projections: Projection[] = [];
  let any = false;
  for (const statement of statements) {
    if (!statement.length) continue;
    if (!DML.has(statement[0].text.toLowerCase()) || statement[0].kind !== "word") return { ok: false, reason: "unsupportedStatement" };
    const result = parseStatement(statement);
    if (!result) return { ok: false, reason: "parseError" };
    tables.push(...result.tables);
    columns.push(...result.columns);
    projections.push(...result.projections);
    any = true;
  }
  return any ? { ok: true, tables, columns, projections } : { ok: false, reason: "parseError" };
}

/** Tables (with aliases) and columns of one DML statement; null when a table position is empty. */
function parseStatement(tokens: Token[]): { tables: TableRef[]; columns: ColumnRef[]; projections: Projection[] } | null {
  const tables: TableRef[] = [];
  const aliases = new Map<string, string>();
  const consumed = new Set<number>();
  let mergeTarget: string | null = null;
  let writeTarget: string | null = null;

  /** Read a table reference at `i` (with optional alias); returns the next index or -1 on error. */
  const tableAt = (i: number, access: Access): number => {
    const t = tokens[i];
    if (t?.text === "(") return i; // Derived table: its own SELECT is scanned in place.
    if (!isName(t)) return isKeyword(t, "dual") ? i + 1 : -1;
    const parts = t.text.split(".");
    const name = parts.pop()!.toUpperCase();
    const owner = parts.length ? parts.join(".") : undefined;
    tables.push({ name, owner, access });
    consumed.add(i);
    aliases.set(name, name);
    aliases.set(t.text.toUpperCase(), name);
    let next = i + 1;
    if (isKeyword(tokens[next], "as")) next++;
    if (isName(tokens[next]) && tokens[next + 1]?.text !== "(") {
      aliases.set(tokens[next].text.toUpperCase(), name);
      consumed.add(next);
      next++;
    }
    return next;
  };

  const first = tokens[0].text.toLowerCase();
  for (let i = 0; i < tokens.length; i++) {
    const word = tokens[i].kind === "word" ? tokens[i].text.toLowerCase() : "";
    let next = -2;
    if (word === "from") {
      const deleting = i > 0 && isKeyword(tokens[i - 1], "delete");
      next = tableAt(i + 1, deleting ? "writes" : "reads");
      if (deleting && next > 0) writeTarget = tables.at(-1)!.name;
      // Comma-separated FROM list.
      while (next > 0 && tokens[next]?.text === ",") next = tableAt(next + 1, "reads");
    } else if (word === "join" || word === "using" || word === "apply") {
      next = tableAt(i + 1, "reads");
    } else if (word === "into") {
      next = tableAt(i + 1, "writes");
      if (next > 0) {
        writeTarget = tables.at(-1)!.name;
        if (first === "merge" && !mergeTarget) mergeTarget = writeTarget;
      }
    } else if (word === "update" && !isKeyword(tokens[i - 1], "for") && !(first === "merge" && mergeTarget)) {
      next = tableAt(i + 1, "writes");
      if (next > 0) writeTarget = tables.at(-1)!.name;
    } else if (word === "delete" && first !== "merge" && isName(tokens[i + 1])) {
      next = tableAt(i + 1, "writes");
      if (next > 0) writeTarget = tables.at(-1)!.name;
    }
    if (next === -1) return null;
    if (next >= 0) i = next - 1;
  }

  const distinct = [...new Set(tables.map(t => t.name))];
  const target = mergeTarget ?? writeTarget;
  const columns: ColumnRef[] = [];
  const projections: Projection[] = [];
  /** Token index → column it resolved to, for SELECT items made of a single column. */
  const selectItems = new Map<number, ColumnRef>();
  type Clause = "select" | "where" | "set" | "insertCols" | "other";
  let clause: Clause = "other";
  let parenDepth = 0;
  let insertDepth = -1;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const word = t.kind === "word" ? t.text.toLowerCase() : "";
    if (t.text === "(") {
      parenDepth++;
      // INSERT column list: `INSERT INTO T (` or MERGE `INSERT (`.
      const prev = tokens[i - 1];
      if (clause === "other" && insertDepth < 0 && (isKeyword(prev, "insert") || (consumed.has(i - 1) && tokens.slice(0, i).some(x => isKeyword(x, "insert"))))) {
        insertDepth = parenDepth;
        clause = "insertCols";
      }
      continue;
    }
    if (t.text === ")") {
      if (clause === "insertCols" && parenDepth === insertDepth) clause = "other";
      parenDepth--;
      continue;
    }
    if (word === "select") { clause = "select"; continue; }
    if (word === "where" || word === "on" || word === "having") { clause = "where"; continue; }
    if (word === "set") { clause = "set"; continue; }
    if (["from", "join", "into", "values", "order", "group", "using", "when", "then", "union"].includes(word)) { clause = "other"; continue; }
    if (!isName(t) || consumed.has(i) || tokens[i + 1]?.text === "(") continue;
    const prev = tokens[i - 1];
    // Column alias in the SELECT list (`expr AS alias`, `expr alias`).
    if (clause === "select" && (isKeyword(prev, "as") || isName(prev) || prev?.kind === "number" || prev?.text === ")" || isKeyword(prev, "end") || prev?.text === "*")) {
      // Alias of a bare column item (`v.COL Alias` / `v.COL AS Alias`): candidate for the projected property.
      const projected = selectItems.get(isKeyword(prev, "as") ? i - 2 : i - 1);
      if (projected) projections.push({ table: projected.table, column: projected.column, alias: t.text });
      continue;
    }
    const parts = t.text.split(".");
    let table: string | undefined;
    let column: string;
    if (parts.length > 1) {
      column = parts.pop()!;
      table = aliases.get(parts.join(".").toUpperCase());
      if (!table) continue;
    } else {
      if (clause === "other") continue;
      column = parts[0];
      table = clause === "insertCols" || (clause === "set" && target) ? target ?? undefined : distinct.length === 1 ? distinct[0] : undefined;
      if (!table) continue;
    }
    const setTarget = clause === "set" && tokens[i + 1]?.text === "=" && (isKeyword(prev, "set") || prev?.text === ",");
    const access: Access = clause === "insertCols" || setTarget ? "writes" : "reads";
    const ref: ColumnRef = { table, column: column.toUpperCase(), access };
    columns.push(ref);
    const itemStart = isKeyword(prev, "select") || isKeyword(prev, "distinct") || prev?.text === ",";
    if (clause === "select" && parenDepth === 0 && itemStart) selectItems.set(i, ref);
  }
  return { tables, columns, projections };
}
