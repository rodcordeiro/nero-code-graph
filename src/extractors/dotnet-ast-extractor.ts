import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { normalizeAttributeName } from "../contracts/attribute-name.js";
import { makeNodeId } from "../contracts/node-id.js";
import {
  GRAPH_SCHEMA_VERSION,
  SAMPLE_LIMIT,
  type GraphDocument,
  type GraphEdge,
  type GraphNode,
  type AttributeArgument,
  type NodeAttribute,
  type SampledCount,
  type MethodWithoutCallsReason,
  type UnresolvedCallReason,
  type UnresolvedPropertyAccessReason,
  type UnresolvedTypeUseReason,
} from "../contracts/types.js";
import type { Extractor } from "../codegraph/ports.js";
import { maskLiterals } from "./dotnet/mask-literals.js";
import { extractDapperSql, type ProjectedProperties } from "./dotnet/dapper-sql.js";
import { extractEfCoreMappings } from "./dotnet/ef-core.js";

const CODE_EXTS = new Set([".cs"]);

export type DotnetAstExtractorOptions = {
  /** Absolute bound root (already allowlisted by caller). */
  boundRoot: string;
  /**
   * Extra attribute names that mark an uncalled method as an `entrypoint` (spec 003, story 17),
   * added to {@link DEFAULT_ENTRYPOINT_ATTRIBUTES}. Namespace and `Attribute` suffix are optional.
   */
  entrypointAttributes?: string[];
  /**
   * Maximum BFS depth (hops over `calls`/`dispatches` from test methods) for
   * `stats.productionMethodsWithoutTestPath` (spec 003, story 21). Default
   * {@link DEFAULT_TEST_PATH_MAX_DEPTH}.
   */
  testPathMaxDepth?: number;
  /**
   * Local wrapper methods whose command argument is Dapper SQL (spec 004), besides the `Query*` /
   * `Execute*` families and `CommandDefinition`. The argument named `sql`/`commandText`, else the first.
   */
  dapperCommandMethods?: string[];
};

/** Default maximum depth of the test-reach BFS (hypothesis: no configured depth existed before). */
export const DEFAULT_TEST_PATH_MAX_DEPTH = 10;

/** Files under `root` with one of `exts` (`.cs` by default, `.csproj` for projects and fingerprint); build dirs skipped. */
function listSourceFiles(root: string, exts: Set<string> = CODE_EXTS): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (
        name === "node_modules" ||
        name === "bin" ||
        name === "obj" ||
        name === "dist" ||
        name === ".nero-code-graph"
      ) {
        continue;
      }
      const full = join(dir, name);
      const st = statSync(full);
      if (st.isDirectory()) walk(full);
      else if (exts.has(extname(name).toLowerCase())) out.push(full);
    }
  };
  walk(root);
  return out;
}

function rel(root: string, abs: string): string {
  return relative(root, abs).replace(/\\/g, "/");
}

const FINGERPRINT_EXTS = new Set([".cs", ".csproj"]);

/** Content-ish fingerprint of C# sources and `.csproj` files under root (path + mtime). */
export function fingerprintDotnetSources(root: string): string {
  const files = listSourceFiles(resolve(root), FINGERPRINT_EXTS).sort();
  return createHash("sha256")
    .update(files.map((f) => rel(resolve(root), f) + ":" + statSync(f).mtimeMs).join("|"))
    .digest("hex")
    .slice(0, 16);
}

/** Line number (1-based) for a character offset. */
function lineAt(text: string, offset: number): number {
  let line = 1;
  const end = Math.min(offset, text.length);
  for (let i = 0; i < end; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

type ClassHit = {
  name: string; kind: string; generic: boolean; arity: number; base: string | null; line: number;
  /** Offset of the declaration keyword. */
  start: number;
  /** Every type reference of the base list (generic arguments kept, `where` dropped). */
  bases: string[];
  /** Attributes declared right before the type declaration. */
  attributes: NodeAttribute[];
  bodyStart: number; bodyEnd: number;
};
type MethodHit = {
  name: string;
  line: number;
  owner: ClassHit;
  returnType: string;
  parameters: string;
  modifiers: string[];
  generic: boolean;
  /** Interface named in an explicit implementation (`void IFoo.M()`). */
  explicitInterface?: string;
  /** Attributes declared right before the method declaration. */
  attributes: NodeAttribute[];
  bodyStart: number;
  bodyEnd: number;
};
type Source = {
  path: string; text: string; raw: string; namespace: string | null; usings: string[];
  classes: ClassHit[]; methods: MethodHit[];
};
type Binding = { name: string; type: string | null; valueStart?: number; valueEnd?: number; start: number; end: number };

const TYPE = String.raw`[A-Za-z_][\w.]*(?:\s*<[^;{}()=]+>)?(?:\[\])?\??`;
const MODIFIERS = String.raw`(?:(?:public|protected|private|internal|static|virtual|override|sealed|abstract|async|partial|new|extern|unsafe|readonly)\s+)*`;
const NON_METHODS = new Set(["if", "while", "for", "foreach", "switch", "catch", "using", "lock", "nameof", "typeof", "sizeof", "new", "async", "await", "return", "delegate"]);
const NAMESPACE_RE = /\bnamespace\s+([A-Za-z_][A-Za-z0-9_.]*)\s*[;{]/g;
const USING_RE = /\busing\s+(?:static\s+)?(?:[A-Za-z_][A-Za-z0-9_]*\s*=\s*)?([A-Za-z_][A-Za-z0-9_.]*)\s*;/g;
const CLASS_RE = /\b(record(?:\s+(?:class|struct))?|class|struct|interface)\s+([A-Za-z_]\w*)\b/g;
const TYPE_NAME = /^(?:global::)?[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/;

/** Match a balanced delimiter in already masked source. */
function matching(text: string, openIdx: number, open = "{", close = "}"): number {
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    if (text[i] === open) depth++;
    else if (text[i] === close && --depth === 0) return i;
  }
  return -1;
}

/** Number of top-level comma-separated items inside a generic argument/parameter list. */
function genericArity(list: string): number {
  let depth = 0;
  let count = 1;
  for (const c of list) {
    if ("<([".includes(c)) depth++;
    else if (">)]".includes(c)) depth--;
    else if (c === "," && depth === 0) count++;
  }
  return count;
}

/** Index key of a type: qualified name, plus `` `arity`` for generic declarations. */
function typeKey(name: string, arity: number): string {
  return arity ? `${name}\`${arity}` : name;
}

/** Match a balanced delimiter scanning backwards from its closing character. */
function matchingBack(text: string, closeIdx: number, open: string, close: string): number {
  let depth = 0;
  for (let i = closeIdx; i >= 0; i--) {
    if (text[i] === close) depth++;
    else if (text[i] === open && --depth === 0) return i;
  }
  return -1;
}

/** Index of the last non-whitespace character at or before `idx`. */
function lastNonSpace(text: string, idx: number): number {
  while (idx >= 0 && /\s/.test(text[idx])) idx--;
  return idx;
}

const CREATED_TYPE = /\bnew\s+((?:global::)?[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*(?:\s*<[^;{}()=]+>)?)\s*$/;

/**
 * Explicitly typed object creation ending at `end` (`new T(...)`, `new T { }`,
 * `new T(...) { }`, `new T<U>()`, any of them in parentheses). Implicit `new(...)`
 * and any other expression yield null. Works on masked source.
 */
function createdTypeBefore(text: string, end: number, depth = 0): { type: string; start: number } | null {
  if (depth > 4 || end < 0) return null;
  let close = end;
  if (text[close] === ")") {
    const open = matchingBack(text, close, "(", ")");
    if (open < 0) return null;
    const innerEnd = lastNonSpace(text, close - 1);
    const inner = createdTypeBefore(text, innerEnd, depth + 1);
    let innerStart = open + 1;
    while (innerStart < close && /\s/.test(text[innerStart])) innerStart++;
    // `(new T())` is a parenthesized creation; `F(new T())` is a call returning something else.
    const before = text[lastNonSpace(text, open - 1)] ?? "";
    if (inner && inner.start === innerStart && !/[\w>)\]]/.test(before)) return inner;
    const header = text.slice(Math.max(0, open - 200), open);
    const hit = header.match(CREATED_TYPE);
    return hit ? { type: hit[1].replace(/\s+/g, ""), start: open - header.length + hit.index! } : null;
  }
  if (text[close] !== "}") return null;
  const open = matchingBack(text, close, "{", "}");
  if (open < 0) return null;
  close = lastNonSpace(text, open - 1);
  let head = close + 1;
  if (text[close] === ")") {
    const args = matchingBack(text, close, "(", ")");
    if (args < 0) return null;
    head = args;
  }
  const header = text.slice(Math.max(0, head - 200), head);
  const hit = header.match(CREATED_TYPE);
  return hit ? { type: hit[1].replace(/\s+/g, ""), start: head - header.length + hit.index! } : null;
}

/** Brace depth before each character; declarations must be immediate class members. */
function depths(text: string): number[] {
  const out: number[] = [];
  let depth = 0;
  for (const c of text) {
    out.push(depth);
    if (c === "{") depth++;
    if (c === "}") depth--;
  }
  return out;
}

/** Read the namespace of the supported single-namespace source layout. */
function extractNamespace(masked: string): string | null {
  NAMESPACE_RE.lastIndex = 0;
  return NAMESPACE_RE.exec(masked)?.[1] ?? null;
}

/** Namespace reachability is only a candidate set, not proof of type use. */
function extractUsings(masked: string): string[] {
  return [...masked.matchAll(new RegExp(USING_RE.source, "g"))].map(m => m[1]);
}

/** Split at top-level commas, respecting generic, call and index brackets. */
function splitTopLevel(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if ("<([".includes(c)) depth++;
    else if (">)]".includes(c)) depth--;
    else if (c === "," && depth === 0) {
      parts.push(list.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(list.slice(start));
  return parts.map(part => part.trim()).filter(Boolean);
}

/**
 * Full base list of a declaration header (text between the name and `{`): skips type
 * parameters and a primary constructor, drops `where` clauses and constructor arguments.
 */
function baseList(header: string): string[] {
  let rest = header.trim();
  if (rest.startsWith("<")) {
    const end = matching(rest, 0, "<", ">");
    if (end < 0) return [];
    rest = rest.slice(end + 1).trim();
  }
  if (rest.startsWith("(")) {
    const end = matching(rest, 0, "(", ")");
    if (end < 0) return [];
    rest = rest.slice(end + 1).trim();
  }
  if (!rest.startsWith(":")) return [];
  rest = rest.slice(1);
  let depth = 0;
  for (let i = 0; i < rest.length; i++) {
    if ("<([".includes(rest[i])) depth++;
    else if (">)]".includes(rest[i])) depth--;
    else if (depth === 0 && /\bwhere\b/.test(rest.slice(i, i + 6)) && (i === 0 || /\s/.test(rest[i - 1]))) {
      rest = rest.slice(0, i);
      break;
    }
  }
  // `Base(args)` in a primary-constructor base list keeps only the type reference.
  return splitTopLevel(rest).map(reference => reference.replace(/\s*\([\s\S]*\)$/, "").replace(/\s+/g, ""));
}

/** Locate type bodies without interpreting literals or comments. */
function extractClasses(masked: string, raw: string): ClassHit[] {
  const hits: ClassHit[] = [];
  for (const m of masked.matchAll(new RegExp(CLASS_RE.source, "g"))) {
    const bodyStart = masked.indexOf("{", m.index + m[0].length);
    if (bodyStart < 0) continue;
    const semicolon = masked.indexOf(";", m.index + m[0].length);
    if (semicolon >= 0 && semicolon < bodyStart) continue;
    const bodyEnd = matching(masked, bodyStart);
    if (bodyEnd < 0) continue;
    const header = masked.slice(m.index + m[0].length, bodyStart).trim();
    const reference = header.match(/^:\s*((?:global::)?[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s*(?=,|$)/)?.[1];
    const typeParameters = header.startsWith("<") ? header.slice(1, matching(header, 0, "<", ">")) : "";
    hits.push({ name: m[2], kind: m[1].replace(/\s+/g, " "), generic: header.startsWith("<"),
      arity: typeParameters ? genericArity(typeParameters) : 0, bases: baseList(header),
      base: reference ?? (header ? "" : null), line: lineAt(masked, m.index), start: m.index,
      attributes: attributesBefore(masked, raw, typeDeclarationStart(masked, m.index)), bodyStart, bodyEnd });
  }
  return hits;
}

const TYPE_MODIFIERS = /\b(?:public|protected|private|internal|static|sealed|abstract|partial|readonly|ref|unsafe|new|file)\s*$/;

/** Start of a type declaration: the keyword offset moved back over its modifiers. */
function typeDeclarationStart(masked: string, keyword: number): number {
  let start = keyword;
  for (let hit = masked.slice(0, start).match(TYPE_MODIFIERS); hit; hit = masked.slice(0, start).match(TYPE_MODIFIERS)) {
    start = hit.index!;
  }
  return start;
}

/**
 * Top-level comma-separated spans of `[from, to)` in masked `text`; spans blank in `raw` (same
 * offsets) are dropped. Masked string literals are blank, so emptiness is judged on `raw`.
 */
function topLevelSpans(text: string, raw: string, from: number, to: number): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  let depth = 0;
  let start = from;
  for (let i = from; i < to; i++) {
    const c = text[i];
    if ("<([{".includes(c)) depth++;
    else if (">)]}".includes(c)) depth--;
    else if (c === "," && depth === 0) {
      spans.push([start, i]);
      start = i + 1;
    }
  }
  spans.push([start, to]);
  return spans.filter(([a, b]) => raw.slice(a, b).trim());
}

const NUMBER = /^-?(?:0[xX][\da-fA-F_]+|0[bB][01_]+|(?:\d[\d_]*)?\.?\d[\d_]*(?:[eE][+-]?\d+)?)(?:[uU][lL]?|[lL][uU]?|[fFdDmM])?$/;
const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", "0": "\0", a: "\x07", b: "\b", f: "\f", v: "\v" };
/** One C# escape sequence: `\uXXXX`, `\xH[H][H][H]`, `\UXXXXXXXX` or a single character. */
const ESCAPE = /\\(?:u([\da-fA-F]{4})|x([\da-fA-F]{1,4})|U([\da-fA-F]{8})|(.))/g;

/** Decoded body of a regular string literal; null when a `\u`/`\x`/`\U` escape is malformed or out of range. */
function unescapeString(body: string): string | null {
  let malformed = false;
  const value = body.replace(ESCAPE, (_, u?: string, x?: string, big?: string, c?: string) => {
    if (c !== undefined) {
      if ("uxU".includes(c)) malformed = true;
      return ESCAPES[c] ?? c;
    }
    const code = parseInt(u ?? x ?? big!, 16);
    if (code > 0x10ffff) malformed = true;
    return malformed ? "" : String.fromCodePoint(code);
  });
  return malformed ? null : value;
}

/**
 * Value of one attribute argument from its raw source text (`expr` trimmed): string, number and
 * boolean literals, and the operand of `nameof`/`typeof`; anything else is an expression.
 */
function attributeValue(expr: string): Omit<AttributeArgument, "name"> {
  if (/^"(?:[^"\\\n]|\\.)*"$/.test(expr)) {
    const value = unescapeString(expr.slice(1, -1));
    return value === null ? { kind: "expression" } : { kind: "string", value };
  }
  if (/^@"(?:[^"]|"")*"$/.test(expr)) return { kind: "string", value: expr.slice(2, -1).replace(/""/g, '"') };
  if (expr === "true" || expr === "false") return { kind: "boolean", value: expr === "true" };
  if (NUMBER.test(expr)) {
    const hex = /^-?0[xX]/.test(expr);
    const digits = expr.replace(/_/g, "").replace(hex ? /(?:[uU][lL]?|[lL][uU]?)$/ : /(?:[uU][lL]?|[lL][uU]?|[fFdDmM])$/, "");
    const value = Number(digits);
    if (Number.isFinite(value)) return { kind: "number", value };
  }
  const operator = expr.match(/^(nameof|typeof)\s*\(([\s\S]*)\)$/);
  if (operator) return { kind: operator[1] as "nameof" | "typeof", value: operator[2].replace(/\s+/g, "") };
  return { kind: "expression" };
}

/** Attribute targets that apply to the declaration itself (`[method: X]`, `[type: X]`). */
const DECLARATION_TARGETS = new Set(["method", "type"]);

/**
 * Attribute lists right before a declaration (`[A]`, `[A, B(1)]`, several lists), in source
 * order. Spans come from the masked text; literal values are read from `raw` at the same offsets.
 * Inside a type body, a `]` right before a member declaration can only close an attribute list.
 */
function attributesBefore(masked: string, raw: string, start: number): NodeAttribute[] {
  const lists: NodeAttribute[][] = [];
  let end = lastNonSpace(masked, start - 1);
  while (end >= 0 && masked[end] === "]") {
    const open = matchingBack(masked, end, "[", "]");
    if (open < 0) break;
    const list: NodeAttribute[] = [];
    let from = open + 1;
    const target = masked.slice(from, end).match(/^\s*(\w+)\s*:(?!:)/);
    if (target) from += target[0].length;
    if (!target || DECLARATION_TARGETS.has(target[1])) {
      for (const [a, b] of topLevelSpans(masked, raw, from, end)) {
        const text = masked.slice(a, b);
        const paren = text.indexOf("(");
        const originalName = (paren < 0 ? text : text.slice(0, paren)).replace(/\s+/g, "");
        const name = normalizeAttributeName(originalName);
        if (!name) continue;
        const args: AttributeArgument[] = [];
        if (paren >= 0) {
          const close = matching(masked, a + paren, "(", ")");
          for (const [x, y] of close < 0 ? [] : topLevelSpans(masked, raw, a + paren + 1, close)) {
            const named = masked.slice(x, y).match(/^\s*([A-Za-z_]\w*)\s*(?:=(?!=)|:(?!:))/);
            const value = attributeValue(raw.slice(named ? x + named[0].length : x, y).trim());
            args.push(named ? { name: named[1], ...value } : value);
          }
        }
        list.push({ name, originalName, arguments: args });
      }
    }
    lists.unshift(list);
    end = lastNonSpace(masked, open - 1);
  }
  return lists.flat();
}

/** Only immediate class declarations become method nodes; retain exact body spans. */
function extractMethods(masked: string, raw: string, classes: ClassHit[]): MethodHit[] {
  const methods: MethodHit[] = [];
  const depth = depths(masked);
  const re = new RegExp(String.raw`\b(${MODIFIERS})(${TYPE})\s+((?:global::)?(?:[A-Za-z_]\w*(?:\s*<[^;{}()=]+>)?\s*\.\s*)*)([A-Za-z_]\w*)\s*(<[^;{}()]+>)?\s*\(`, "g");
  for (const m of masked.matchAll(re)) {
    const owner = classes.filter(c => m.index > c.bodyStart && m.index < c.bodyEnd)
      .sort((a, b) => b.bodyStart - a.bodyStart)[0];
    if (!owner || depth[m.index] !== depth[owner.bodyStart] + 1) continue;
    const name = m[4];
    const explicitInterface = m[3] ? m[3].replace(/\s+/g, "").replace(/\.$/, "") : undefined;
    if (name === owner.name || NON_METHODS.has(name) || NON_METHODS.has(m[2])) continue;
    const paramStart = m.index + m[0].lastIndexOf("(");
    const paramEnd = matching(masked, paramStart, "(", ")");
    if (paramEnd < 0) continue;
    let start = paramEnd + 1;
    while (start < masked.length && /\s/.test(masked[start])) start++;
    let end = -1;
    if (masked[start] === "{") end = matching(masked, start);
    else if (masked.slice(start, start + 2) === "=>") {
      start += 2;
      end = masked.indexOf(";", start);
    } else if (masked[start] === ";") end = start;
    if (end < 0 || end > owner.bodyEnd) continue;
    methods.push({ name, line: lineAt(masked, m.index), owner, explicitInterface,
      attributes: attributesBefore(masked, raw, m.index), modifiers: m[1].trim().split(/\s+/), generic: Boolean(m[5]),
      returnType: m[2].replace(/\s+/g, ""), parameters: masked.slice(paramStart + 1, paramEnd),
      bodyStart: start, bodyEnd: end });
  }
  return methods;
}

/** C# keywords and contextual words that never name a referenced type. */
const NOT_TYPES = new Set(("abstract as base bool break byte case catch char checked class const continue decimal default " +
  "delegate do double else enum event explicit extern false finally fixed float for foreach goto if implicit in int " +
  "interface internal is lock long namespace new null object operator out override params private protected public " +
  "readonly ref return sbyte sealed short sizeof stackalloc static string struct switch this throw true try typeof uint " +
  "ulong unchecked unsafe ushort using virtual void volatile while var dynamic async await yield record partial get set " +
  "init add remove when where nameof not and or with global nint nuint let from select orderby group into join on " +
  "equals by ascending descending required scoped").split(" "));
/** Whether the first segment of a type reference (after `global::`) is a keyword, so not a type. */
const isKeywordHead = (reference: string) => NOT_TYPES.has(reference.replace(/^global::/, "").split(/[.<]/)[0]);
/** Words that follow an expression, so `x is` / `x in` is never a declaration or a cast. */
const AFTER_EXPRESSION = new Set(["is", "as", "in", "and", "or", "not", "when", "with", "switch", "where", "select",
  "into", "on", "equals", "by", "ascending", "descending", "orderby", "group", "join", "let", "from"]);
/** Keywords that may precede a cast: `return (T)x`. */
const BEFORE_CAST = new Set(["return", "await", "throw", "in", "case", "yield"]);

/** Closing `>` of a generic argument list opened at `open`; -1 when it is a comparison instead. */
function genericClose(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length && i < open + 500; i++) {
    const c = text[i];
    if (c === "<") depth++;
    else if (c === ">" && --depth === 0) return i;
    else if (";{}()=&|".includes(c)) return -1;
  }
  return -1;
}

/** Type reference starting at `start` (qualified name plus optional generic arguments), whitespace removed. */
function readType(text: string, start: number): { type: string; end: number } | null {
  const head = /(?:global::)?[A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*)*/y;
  head.lastIndex = start;
  const m = head.exec(text);
  if (!m) return null;
  let end = start + m[0].length;
  let next = end;
  while (/\s/.test(text[next] ?? "")) next++;
  if (text[next] === "<") {
    const close = genericClose(text, next);
    if (close > 0) end = close + 1;
  }
  return { type: text.slice(start, end).replace(/\s+/g, ""), end };
}

/**
 * Cast `(T)operand` whose `(` is at `open` (masked text): `T` as written (nullable/array suffix kept),
 * its start, and the offset of the operand. A parenthesised expression (`(x) is`, `F(x)`, `(x) + 1`)
 * is not a cast: the `(` must not follow a value (unless after `return`/`await`...) and the `)` must be
 * followed by an identifier or `(`.
 */
function castAt(text: string, open: number): { type: string; start: number; operand: number } | null {
  const before = lastNonSpace(text, open - 1);
  if (/[\w)\]]/.test(text[before] ?? "") &&
    !BEFORE_CAST.has(text.slice(Math.max(0, before - 20), before + 1).match(/(\w+)$/)?.[1] ?? "")) return null;
  let start = open + 1;
  while (/\s/.test(text[start] ?? "")) start++;
  const hit = readType(text, start);
  if (!hit) return null;
  const cast = /((?:\?|\[[\s,]*\])*)\s*\)\s*(@?[A-Za-z_]\w*|\()/y;
  cast.lastIndex = hit.end;
  const tail = cast.exec(text);
  if (!tail || AFTER_EXPRESSION.has(tail[2])) return null;
  return { type: hit.type + tail[1].replace(/\s+/g, ""), start, operand: hit.end + tail[0].length - tail[2].length };
}

/** A primary operand: identifier chain (`this.x.y`), optionally invoked once (`x.F(...)`). */
const SIMPLE_OPERAND = /^\s*@?[A-Za-z_]\w*(?:\s*\??\.\s*[A-Za-z_]\w*)*\s*(?:\([^()]*\))?\s*$/;
const AS_CAST = /^\s*(@?[A-Za-z_]\w*(?:\s*\??\.\s*[A-Za-z_]\w*)*\s*(?:\([^()]*\))?)\s+as\s+((?:global::)?[A-Za-z_][\w.]*(?:\s*<[^;{}()]*>)?\??)\s*$/;

/**
 * Type of a whole expression that is a single cast of a primary operand (masked text): `(T)x`,
 * `(T)x.F()` or `x as T` give `T`; anything else (`(T)x + y`, `a ?? b as T`, no cast) gives null.
 */
function castExpressionType(expression: string): string | null {
  const open = expression.search(/\S/);
  if (expression[open] === "(") {
    const cast = castAt(expression, open);
    return cast && SIMPLE_OPERAND.test(expression.slice(cast.operand)) ? cast.type : null;
  }
  return expression.match(AS_CAST)?.[2].replace(/\s+/g, "") ?? null;
}

/**
 * A type reference in a type-use position (spec 003, story 2). `chain` marks a dotted expression
 * head (`T.Member`, `nameof(T.Member)`) whose longest resolving prefix is the type; `attribute`
 * marks an attribute name (`[X]` resolves `XAttribute`, then `X`).
 */
type TypeUse = { reference: string; offset: number; chain?: boolean; attribute?: boolean };

/**
 * Syntactic type uses of a source, in offset order: declarations (parameter, return, property,
 * field, variable, `foreach` and `catch` variables), base lists, `new T`, static receivers, `typeof`,
 * `nameof`, `default`, casts, `is`/`as` and attributes. Generic arguments stay inside `reference`.
 * `using`/`namespace` directives are skipped.
 */
function collectTypeUses(source: Source): TypeUse[] {
  const blank = (directive: string) => directive.replace(/[^\n]/g, " ");
  const text = source.text.replace(new RegExp(USING_RE.source, "g"), blank).replace(/\bnamespace\s+[\w.]+/g, blank);
  const uses = new Map<number, TypeUse>();
  const add = (offset: number, flags: Omit<TypeUse, "reference" | "offset"> = {}) => {
    if (uses.has(offset)) return;
    const hit = readType(text, offset);
    if (!hit || isKeywordHead(hit.type)) return;
    uses.set(offset, { reference: hit.type, offset, ...flags });
  };
  const after = (re: RegExp, flags: Omit<TypeUse, "reference" | "offset"> = {}) => {
    for (const m of text.matchAll(re)) add(m.index + m[0].length, flags);
  };
  // Attribute lists: `[` opening a line or right after `{`, `}`, `;` or another list.
  for (const m of text.matchAll(/(?:^[ \t]*|[{};\]]\s*)\[/gm)) {
    const open = m.index + m[0].length - 1;
    const close = matching(text, open, "[", "]");
    if (close < 0) continue;
    let start = open + 1 + (text.slice(open + 1, close).match(/^\s*\w+\s*:(?!:)/)?.[0].length ?? 0);
    let depth = 0;
    for (let i = start; i <= close; i++) {
      if ("<([".includes(text[i])) depth++;
      else if (">)".includes(text[i])) depth--;
      else if ((text[i] === "," && depth === 0) || i === close) {
        let at = start;
        while (at < i && /\s/.test(text[at])) at++;
        if (at < i) add(at, { attribute: true });
        start = i + 1;
      }
    }
  }
  after(/\bnew\s+/g);
  after(/\b(?:is|as)\s+(?:not\s+)?/g);
  after(/\btypeof\s*\(\s*/g);
  after(/\bnameof\s*\(\s*/g, { chain: true });
  // `default(T)`, `catch (T)` without a variable and `foreach (T item in ...)`.
  after(/\b(?:default|catch|foreach)\s*\(\s*/g);
  for (const m of text.matchAll(/\(\s*/g)) {
    if (castAt(text, m.index)) add(m.index + m[0].length);
  }
  // Declarations: `T name` followed by `;`, `=`, `,`, `)`, `(`, `{` or `<`.
  for (const m of text.matchAll(/(?<![\w.]|::)[A-Za-z_]/g)) {
    const hit = readType(text, m.index);
    if (!hit) continue;
    const declaration = /(?:\?|\[[\s,]*\])*\s+(@?[A-Za-z_]\w*)\s*[;=,)({<]/y;
    declaration.lastIndex = hit.end;
    const tail = declaration.exec(text);
    if (tail && !AFTER_EXPRESSION.has(tail[1])) add(m.index);
  }
  for (const cls of source.classes) {
    const header = text.slice(cls.start, cls.bodyStart);
    let from = header.indexOf(":");
    for (const base of cls.bases) {
      const at = from < 0 ? -1 : header.indexOf(base.replace(/<.*$/, "").split(".")[0], from);
      if (at < 0) break;
      add(cls.start + at);
      from = at + 1;
    }
  }
  // Static receivers: an uppercase dotted head (`T.Member`) not reached by another position.
  for (const m of text.matchAll(/(?<![\w.]|::)[A-Z]\w*\s*\./g)) add(m.index, { chain: true });
  return [...uses.values()].sort((a, b) => a.offset - b.offset);
}

type Target = { source: Source; method: MethodHit };
type Owner = { source: Source; owner: ClassHit };
/**
 * `unresolved` marks a receiver whose type is not a local type: `targets` are then name-only
 * homonyms (subject to the applicability filter) and `reason` says why none may be local.
 */
type CallResolution = {
  targets: Target[]; certain: boolean;
  unresolved?: { reason: Exclude<UnresolvedCallReason, "discardedIncompatible"> };
};

/** Index declarations by qualified name and follow only unique local class identities. */
function indexHierarchy(sources: Source[]) {
  const types = new Map<string, Owner[]>();
  const methods = new Map<ClassHit, Map<string, Target[]>>();
  const blockers = new Map<ClassHit, Map<string, boolean>>();
  const contexts = new Map<Source, { imports: string[]; unsupported: boolean; aliases: boolean }>();
  const topLevel = new Set<ClassHit>();
  const add = <K, V>(index: Map<K, V[]>, key: K, value: V) => {
    const entries = index.get(key) ?? [];
    entries.push(value);
    index.set(key, entries);
  };
  for (const source of sources) {
    const unsupported = [...source.text.matchAll(new RegExp(NAMESPACE_RE.source, "g"))].length > 1 ||
      /^\s*#(?:if|elif|else)\b/m.test(source.text);
    contexts.set(source, {
      imports: [...source.text.matchAll(/\busing\s+([\w.]+)\s*;/g)].map(match => match[1]),
      unsupported,
      aliases: /\busing\s+(?:static\s+|\w+\s*=)/.test(source.text),
    });
    for (const owner of source.classes) {
      if (source.classes.some(other => other.bodyStart < owner.bodyStart && owner.bodyEnd < other.bodyEnd)) continue;
      topLevel.add(owner);
      add(types, typeKey(qualifiedName(source, owner), owner.arity), { source, owner });
      const body = source.text.slice(owner.bodyStart + 1, owner.bodyEnd);
      const depth = depths(body);
      const names = new Map<string, boolean>();
      const declarations = new RegExp(String.raw`\b(${MODIFIERS})${TYPE}\s+([A-Za-z_]\w*)\s*(?=\{|;|=>|=)|\b(${MODIFIERS})${TYPE}\s+([A-Za-z_]\w*)\s*<[^;{}()]+>\s*\([^;{}]*\)\s+where\b`, "g");
      for (const match of body.matchAll(declarations)) {
        if (depth[match.index] !== 0) continue;
        if (!/\b(?:public|protected|internal)\b/.test(match[1] ?? match[3])) continue;
        names.set(match[2] ?? match[4], Boolean(match[2]) || names.get(match[4]) === true);
      }
      blockers.set(owner, names);
    }
    for (const method of source.methods) {
      const members = methods.get(method.owner) ?? new Map<string, Target[]>();
      add(members, method.name, { source, method });
      methods.set(method.owner, members);
    }
  }
  /**
   * Candidate local types of `reference` written in `source`: the hits of the first lexical scope
   * (enclosing namespaces, then the file's usings and the global namespace) that has any, matched
   * by generic arity. `blocked` is `"alias"` when the file has an alias and the reference is not
   * `global::`-qualified, `"conservative"` when the file is outside the supported layout (several
   * namespaces, conditional directives) or a hit lies in such a file.
   */
  const resolve = (source: Source, reference: string): { hits: Owner[]; blocked?: "alias" | "conservative" } => {
    const context = contexts.get(source)!;
    if (context.unsupported) return { hits: [], blocked: "conservative" };
    const generic = reference.match(/^([^<]+?)\s*<(.*)>$/);
    const bare = generic ? generic[1] : reference;
    if (!TYPE_NAME.test(bare)) return { hits: [] };
    const arity = generic ? genericArity(generic[2]) : 0;
    const absolute = bare.startsWith("global::");
    const name = typeKey(bare.replace(/^global::/, ""), arity);
    const namespaces = source.namespace?.split(".") ?? [];
    if (!absolute && context.aliases) return { hits: [], blocked: "alias" };
    const scopes = absolute ? [[name]] : [
      ...namespaces.map((_, i) => [`${namespaces.slice(0, namespaces.length - i).join(".")}.${name}`]),
      [name, ...context.imports.map(namespace => `${namespace}.${name}`)],
    ];
    for (const scope of scopes) {
      const hits = [...new Set(scope)].flatMap(key => types.get(key) ?? []);
      if (!hits.length) continue;
      if (hits.some(hit => contexts.get(hit.source)!.unsupported)) return { hits: [], blocked: "conservative" };
      return { hits };
    }
    return { hits: [] };
  };
  const lookup = ({ source, owner }: Owner, reference: string): Owner | undefined => {
    if (!topLevel.has(owner)) return undefined;
    const { hits } = resolve(source, reference);
    return hits.length === 1 ? hits[0] : undefined;
  };
  const baseOf = (declaration: Owner): Owner | null | undefined => {
    if (declaration.owner.base === null) return null;
    const hit = lookup(declaration, declaration.owner.base);
    if (hit?.owner.kind === "interface") return null;
    return hit && ["class", "record", "record class"].includes(hit.owner.kind) ? hit : undefined;
  };
  return { baseOf, lookup, resolve, methods, blockers };
}

const CLASS_KINDS = new Set(["class"]);
const RECORD_KINDS = new Set(["record", "record class"]);

/**
 * `imports` file → file by type use (spec 003): one edge per pair, evidence on the first use.
 * `EXTRACTED` when a use resolves to a single local type, `AMBIGUOUS` (one per candidate file) when
 * the first scope with hits has several; any `EXTRACTED` use of the pair wins. External types, uses
 * of the own file and blocked files emit nothing: `blockedByAlias` for an alias, `blockedConservatively`
 * for several namespaces, conditional directives or a hit in such a file.
 * Generic arguments count as uses at the same offset.
 * Returns the unresolved uses by reason (`stats.unresolvedTypeUses`).
 */
function emitTypeUseImports(
  sources: Source[],
  hierarchy: ReturnType<typeof indexHierarchy>,
  fileId: (source: Source) => string,
  addEdge: (edge: GraphEdge) => void,
): Record<UnresolvedTypeUseReason, number> {
  const unresolved: Record<UnresolvedTypeUseReason, number> =
    { externalType: 0, ambiguous: 0, blockedByAlias: 0, blockedConservatively: 0 };
  for (const source of sources) {
    const pairs = new Map<Source, { offset: number; certain: boolean }>();
    const link = (target: Source, offset: number, certain: boolean) => {
      if (target === source) return;
      const previous = pairs.get(target);
      if (!previous || (certain && !previous.certain)) pairs.set(target, { offset, certain });
    };
    const use = (reference: string, offset: number, candidates: string[]) => {
      let resolved = false;
      for (const candidate of candidates) {
        const { hits, blocked } = hierarchy.resolve(source, candidate);
        if (blocked) {
          unresolved[blocked === "alias" ? "blockedByAlias" : "blockedConservatively"]++;
          return;
        }
        if (!hits.length) continue;
        if (hits.length > 1) unresolved.ambiguous++;
        for (const hit of hits) link(hit.source, offset, hits.length === 1);
        resolved = true;
        break;
      }
      if (!resolved) unresolved.externalType++;
      const generic = reference.match(/^[^<]+<(.*)>$/);
      for (const argument of generic ? splitTopLevel(generic[1]) : []) {
        const inner = argument.replace(/(?:\?|\[[\s,]*\])+$/, "");
        if (TYPE_NAME.test(inner.replace(/<.*>$/, "")) && !isKeywordHead(inner)) {
          use(inner, offset, [inner]);
        }
      }
    };
    for (const { reference, offset, chain, attribute } of collectTypeUses(source)) {
      const candidates = [reference];
      if (chain) {
        const segments = reference.split(".");
        for (let i = segments.length - 1; i > 0; i--) candidates.push(segments.slice(0, i).join("."));
      } else if (attribute && !/Attribute(?:<|$)/.test(reference)) {
        candidates.unshift(reference.replace(/^([^<]+)/, "$1Attribute"));
      }
      use(reference, offset, candidates);
    }
    for (const [target, { offset, certain }] of pairs) {
      addEdge({ from: fileId(source), to: fileId(target), kind: "imports", provenance: certain ? "EXTRACTED" : "AMBIGUOUS",
        evidence: { file: source.path, line: lineAt(source.text, offset) } });
    }
  }
  return unresolved;
}

/** Parameter count used to match an interface member with its implementation (C# requires equal lists). */
function parameterCount(method: MethodHit): number {
  return method.parameters.trim() ? splitTopLevel(method.parameters).length : 0;
}

/**
 * Publish the verified type hierarchy and the candidate interface → implementation links.
 * - `inherits` / `implements`: `EXTRACTED` when the base reference resolves to a single local
 *   type (`AMBIGUOUS` if a v1 class id collapses); unresolved or external bases emit nothing.
 * - `dispatches`: always `INFERRED` (ADR-0002) — one per local implementation of each interface
 *   method, found on the implementer or up its local base-class chain; explicit implementations count.
 * Returns the number of base references that do not resolve to a local type (`stats.unresolvedBases`).
 */
function emitTypeRelations(
  sources: Source[],
  hierarchy: ReturnType<typeof indexHierarchy>,
  classId: (source: Source, cls: ClassHit) => string,
  methodId: (source: Source, method: MethodHit) => string,
  addEdge: (edge: GraphEdge) => void,
): number {
  let unresolvedBases = 0;
  const classIdCounts = new Map<string, number>();
  for (const source of sources) for (const cls of source.classes) {
    const id = classId(source, cls);
    classIdCounts.set(id, (classIdCounts.get(id) ?? 0) + 1);
  }
  const relations = new Map<ClassHit, { target: Owner; kind: "inherits" | "implements" }[]>();
  for (const source of sources) for (const cls of source.classes) {
    const resolved: { target: Owner; kind: "inherits" | "implements" }[] = [];
    for (const reference of cls.bases) {
      const target = hierarchy.lookup({ source, owner: cls }, reference);
      if (!target) unresolvedBases++;
      if (!target || target.owner === cls) continue;
      let kind: "inherits" | "implements" | null = null;
      if (target.owner.kind === "interface") kind = cls.kind === "interface" ? "inherits" : "implements";
      else if ((CLASS_KINDS.has(cls.kind) && CLASS_KINDS.has(target.owner.kind)) ||
        (RECORD_KINDS.has(cls.kind) && RECORD_KINDS.has(target.owner.kind))) kind = "inherits";
      if (!kind) continue;
      resolved.push({ target, kind });
      const from = classId(source, cls);
      const to = classId(target.source, target.owner);
      addEdge({ from, to, kind,
        provenance: classIdCounts.get(from) === 1 && classIdCounts.get(to) === 1 ? "EXTRACTED" : "AMBIGUOUS",
        evidence: { file: source.path, line: cls.line } });
    }
    relations.set(cls, resolved);
  }
  const ancestors = (cls: ClassHit): Set<ClassHit> => {
    const seen = new Set<ClassHit>();
    const queue = [cls];
    while (queue.length) {
      for (const { target } of relations.get(queue.shift()!) ?? []) {
        if (seen.has(target.owner) || target.owner === cls) continue;
        seen.add(target.owner);
        queue.push(target.owner);
      }
    }
    return seen;
  };
  const baseClass = (cls: ClassHit) => relations.get(cls)?.find(r => r.kind === "inherits" && r.target.owner.kind !== "interface")?.target;
  const emitted = new Set<string>();
  const implementers = sources.flatMap(source => source.classes.filter(cls => cls.kind !== "interface")
    .map(owner => ({ source, owner, ancestors: ancestors(owner) })));
  for (const source of sources) for (const port of source.classes) {
    if (port.kind !== "interface") continue;
    const members = source.methods.filter(m => m.owner === port && !m.explicitInterface);
    if (!members.length) continue;
    for (const implementer of implementers) {
      if (!implementer.ancestors.has(port)) continue;
      for (const member of members) {
        const seen = new Set<ClassHit>();
        let level: Owner | undefined = implementer;
        while (level && !seen.has(level.owner)) {
          seen.add(level.owner);
          const current: Owner = level;
          const found = current.source.methods.filter(m => m.owner === current.owner && m.name === member.name &&
            !m.modifiers.includes("static") && m.generic === member.generic &&
            parameterCount(m) === parameterCount(member) &&
            (m.explicitInterface
              ? hierarchy.lookup(current, m.explicitInterface)?.owner === port
              : m.modifiers.includes("public")));
          for (const target of found) {
            const from = methodId(source, member);
            const to = methodId(current.source, target);
            if (emitted.has(`${from}|${to}`)) continue;
            emitted.add(`${from}|${to}`);
            addEdge({ from, to, kind: "dispatches", provenance: "INFERRED",
              evidence: { file: implementer.source.path, line: implementer.owner.line } });
          }
          if (found.length) break;
          level = baseClass(current.owner);
        }
      }
    }
  }
  return unresolvedBases;
}

/** Known test-framework method attributes (xUnit, NUnit, MSTest): entry points and test-code marks. */
const TEST_ATTRIBUTE_NAMES = ["Fact", "Theory", "Test", "TestCase", "TestMethod", "DataTestMethod"] as const;
const TEST_ATTRIBUTES: ReadonlySet<string> = new Set(TEST_ATTRIBUTE_NAMES);

/**
 * Attributes that mark an uncalled method as an entry point by default: test frameworks (xUnit,
 * NUnit, MSTest), ASP.NET Core HTTP actions and the known task attribute (spec 003, story 17).
 */
export const DEFAULT_ENTRYPOINT_ATTRIBUTES: readonly string[] = [
  ...TEST_ATTRIBUTE_NAMES,
  "HttpGet", "HttpPost", "HttpPut", "HttpPatch", "HttpDelete", "HttpHead", "HttpOptions", "Route",
  "Task",
];

/** `PackageReference` ids of a known test framework (xUnit, NUnit, MSTest), case-insensitive. */
const TEST_PACKAGE_RE = /^(?:xunit|nunit|mstest)(?:\.|$)/i;

/**
 * Project directories (relative to root, `""` for root) mapped to whether a `.csproj` there
 * references a known test framework by `PackageReference`. Plain text read: MSBuild,
 * `Directory.Build.props` and imports are not evaluated.
 */
function readProjects(root: string): Map<string, boolean> {
  const projects = new Map<string, boolean>();
  for (const project of listSourceFiles(root, new Set([".csproj"]))) {
    const text = readFileSync(project, "utf8").replace(/<!--[\s\S]*?-->/g, "");
    const test = [...text.matchAll(/<PackageReference\b[^>]*?\bInclude\s*=\s*"([^"]+)"/gi)]
      .some(m => TEST_PACKAGE_RE.test(m[1].trim()));
    const dir = rel(root, dirname(project));
    projects.set(dir, (projects.get(dir) ?? false) || test);
  }
  return projects;
}

/**
 * Whether a source is test code: its nearest project directory above it references a test
 * framework, or one of its methods carries a known test attribute.
 */
function isTestSource(source: Source, projects: Map<string, boolean>): boolean {
  if (source.methods.some(method => method.attributes.some(attribute => TEST_ATTRIBUTES.has(attribute.name)))) return true;
  const parent = (path: string) => path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  for (let dir = parent(source.path); ; dir = parent(dir)) {
    const test = projects.get(dir);
    if (test !== undefined) return test;
    if (dir === "") return false;
  }
}

/** Strongest reason first: a collapsed id takes the reason of its strongest declaration. */
const WITHOUT_CALLS_ORDER: MethodWithoutCallsReason[] =
  ["entrypoint", "interfaceMemberWithoutCallers", "implementationWithoutInbound", "unexplained"];

/**
 * Production methods without test path (spec 003, stories 20-21): a multi-source BFS from every
 * `testCode` method over `calls` and `dispatches`, stopping after `maxDepth` hops. Every method
 * node without the mark that the BFS does not reach is listed; test methods never are.
 *
 * @param nodes Graph nodes (method nodes carry the `testCode` mark).
 * @param edges Graph edges (only `calls`/`dispatches` are followed).
 * @param maxDepth Maximum number of hops from a test method.
 * @returns Count, depth used and up to `SAMPLE_LIMIT` sorted ids.
 */
function productionMethodsWithoutTestPath(
  nodes: GraphNode[],
  edges: GraphEdge[],
  maxDepth: number,
): SampledCount & { depth: number } {
  const adjacency = new Map<string, string[]>();
  for (const edge of edges) {
    if (edge.kind !== "calls" && edge.kind !== "dispatches") continue;
    const list = adjacency.get(edge.from) ?? [];
    list.push(edge.to);
    adjacency.set(edge.from, list);
  }
  const methods = nodes.filter(node => node.kind === "method");
  let frontier = methods.filter(node => node.testCode === true).map(node => node.id);
  const reached = new Set(frontier);
  for (let depth = 0; depth < maxDepth && frontier.length; depth++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const to of adjacency.get(id) ?? []) {
        if (reached.has(to)) continue;
        reached.add(to);
        next.push(to);
      }
    }
    frontier = next;
  }
  const without = methods.filter(node => node.testCode !== true && !reached.has(node.id)).map(node => node.id).sort();
  return { count: without.length, depth: maxDepth, sampleIds: without.slice(0, SAMPLE_LIMIT) };
}

/**
 * Classify method nodes with no incoming `calls`/`dispatches` (spec 002, slice 9). Runs after every
 * edge is emitted. Reasons, strongest first:
 * - `entrypoint`: `Main`, an entry-point attribute (`entrypointAttributes`), or an `override` whose base member is not found
 *   in the local base-class chain (base not resolved in the checkout, e.g. `BackgroundService`);
 * - `interfaceMemberWithoutCallers`: a member declared on an interface;
 * - `implementationWithoutInbound`: an explicit interface implementation, an `override` of a local
 *   base member, or a public instance method of a type with a base reference that does not resolve
 *   locally (an external interface such as `IDisposable` may require it);
 * - `unexplained`: anything else (dead-code candidate).
 * Also reports `interfaceMethodsWithoutImplementation`: instance interface members with no outgoing
 * `dispatches`, whether or not the interface has any local relation (story 47).
 */
function classifyMethodsWithoutCalls(
  sources: Source[],
  hierarchy: ReturnType<typeof indexHierarchy>,
  methodId: (source: Source, method: MethodHit) => string,
  edges: GraphEdge[],
  entrypointAttributes: ReadonlySet<string>,
): {
  methodsWithoutCalls: Record<MethodWithoutCallsReason, SampledCount>;
  interfaceMethodsWithoutImplementation: SampledCount;
} {
  const inbound = new Set(edges.filter(e => e.kind === "calls" || e.kind === "dispatches").map(e => e.to));
  const dispatching = new Set(edges.filter(e => e.kind === "dispatches").map(e => e.from));
  const hasExternalBase = (source: Source, cls: ClassHit) =>
    cls.bases.some(reference => !hierarchy.lookup({ source, owner: cls }, reference));
  const overridesLocalMember = (source: Source, method: MethodHit) => {
    const seen = new Set<ClassHit>();
    for (let level = hierarchy.baseOf({ source, owner: method.owner }); level && !seen.has(level.owner);
      level = hierarchy.baseOf(level)) {
      seen.add(level.owner);
      if (hierarchy.methods.get(level.owner)?.has(method.name)) return true;
    }
    return false;
  };
  const reasonOf = (source: Source, method: MethodHit): MethodWithoutCallsReason => {
    const override = method.modifiers.includes("override");
    if (method.name === "Main" || method.attributes.some(attribute => entrypointAttributes.has(attribute.name))) return "entrypoint";
    if (override && !overridesLocalMember(source, method)) return "entrypoint";
    if (method.owner.kind === "interface") return "interfaceMemberWithoutCallers";
    if (method.explicitInterface || override) return "implementationWithoutInbound";
    if (method.modifiers.includes("public") && !method.modifiers.includes("static") &&
      hasExternalBase(source, method.owner)) return "implementationWithoutInbound";
    return "unexplained";
  };
  const byId = new Map<string, MethodWithoutCallsReason>();
  const withoutImplementation = new Set<string>();
  for (const source of sources) for (const method of source.methods) {
    const id = methodId(source, method);
    if (method.owner.kind === "interface" && !method.modifiers.includes("static") && !dispatching.has(id)) withoutImplementation.add(id);
    if (inbound.has(id)) continue;
    const reason = reasonOf(source, method);
    const previous = byId.get(id);
    if (!previous || WITHOUT_CALLS_ORDER.indexOf(reason) < WITHOUT_CALLS_ORDER.indexOf(previous)) byId.set(id, reason);
  }
  const sampled = (members: string[]): SampledCount =>
    ({ count: members.length, sampleIds: members.sort().slice(0, SAMPLE_LIMIT) });
  const methodsWithoutCalls = Object.fromEntries(WITHOUT_CALLS_ORDER.map(reason =>
    [reason, sampled([...byId].filter(([, r]) => r === reason).map(([id]) => id))])) as
    Record<MethodWithoutCallsReason, SampledCount>;
  return { methodsWithoutCalls, interfaceMethodsWithoutImplementation: sampled([...withoutImplementation]) };
}

/**
 * Local request handlers indexed by request declaration (spec 002, request → handler): a
 * non-interface type is a handler of R when some base reference has R as its first generic
 * argument (whatever the base is named, local or external) and it declares an instance `Handle`.
 */
function indexRequestHandlers(sources: Source[], hierarchy: ReturnType<typeof indexHierarchy>): Map<ClassHit, Target[]> {
  const handlers = new Map<ClassHit, Target[]>();
  for (const source of sources) for (const cls of source.classes) {
    if (cls.kind === "interface") continue;
    const handles = source.methods.filter(m => m.owner === cls && m.name === "Handle" && !m.modifiers.includes("static"));
    if (!handles.length) continue;
    const requests = new Set<ClassHit>();
    for (const reference of cls.bases) {
      const generic = reference.match(/^[^<]+<(.*)>$/);
      const first = generic ? splitTopLevel(generic[1])[0] : undefined;
      const request = first ? hierarchy.lookup({ source, owner: cls }, first) : undefined;
      if (request && request.owner !== cls) requests.add(request.owner);
    }
    for (const request of requests) {
      handlers.set(request, [...(handlers.get(request) ?? []), ...handles.map(method => ({ source, method }))]);
    }
  }
  return handlers;
}

// ---- Properties and reads/writes (spec 004, slice 2) ----

/** Property declared as an immediate member of a type (auto, bodied, `init`, expression-bodied). */
type PropertyHit = { name: string; type: string; line: number; owner: ClassHit };
type PropertyTarget = { source: Source; property: PropertyHit };

/** Words a property-declaration match may capture as "type" that never are one. */
const NOT_PROPERTY_TYPES = new Set(["class", "struct", "interface", "record", "enum", "event", "delegate",
  "namespace", "return", "new", "else", "operator", "get", "set", "init", "await", "throw", "case", "using"]);

/**
 * Property declarations of a source (masked text): `T Name {` or `T Name =>` directly inside a
 * type body. Fields (`T name;`, `T name =`), methods, events, indexers and explicit interface
 * implementations are not properties here.
 */
function extractProperties(masked: string, classes: ClassHit[]): PropertyHit[] {
  const hits: PropertyHit[] = [];
  const depth = depths(masked);
  const re = new RegExp(String.raw`\b${MODIFIERS}(?:required\s+)?(${TYPE})\s+([A-Za-z_]\w*)\s*(?=\{|=>)`, "g");
  for (const m of masked.matchAll(re)) {
    const owner = classes.filter(c => m.index > c.bodyStart && m.index < c.bodyEnd)
      .sort((a, b) => b.bodyStart - a.bodyStart)[0];
    if (!owner || depth[m.index] !== depth[owner.bodyStart] + 1) continue;
    if (NOT_PROPERTY_TYPES.has(m[1]) || /\bevent\s+$/.test(masked.slice(Math.max(0, m.index - 12), m.index))) continue;
    hits.push({ name: m[2], type: m[1].replace(/\s+/g, ""), line: lineAt(masked, m.index), owner });
  }
  return hits;
}

/**
 * Properties of every source indexed by declaring type and by name, plus the field types of each
 * type (a field in a chain is followed by its type without emitting an edge).
 */
function indexProperties(sources: Source[]) {
  const byOwner = new Map<ClassHit, Map<string, PropertyTarget>>();
  const byName = new Map<string, PropertyTarget[]>();
  const fields = new Map<ClassHit, Map<string, string>>();
  const all: PropertyTarget[] = [];
  for (const source of sources) {
    for (const property of extractProperties(source.text, source.classes)) {
      const target = { source, property };
      all.push(target);
      const members = byOwner.get(property.owner) ?? new Map<string, PropertyTarget>();
      if (!members.has(property.name)) members.set(property.name, target);
      byOwner.set(property.owner, members);
      byName.set(property.name, [...byName.get(property.name) ?? [], target]);
    }
    for (const owner of source.classes) {
      const body = source.text.slice(owner.bodyStart + 1, owner.bodyEnd);
      const depth = depths(body);
      const types = new Map<string, string>();
      for (const m of body.matchAll(new RegExp(String.raw`\b${MODIFIERS}(${TYPE})\s+([A-Za-z_]\w*)\s*(?=[;=,])`, "g"))) {
        if (depth[m.index] === 0 && !NON_METHODS.has(m[1])) types.set(m[2], m[1].replace(/\s+/g, ""));
      }
      fields.set(owner, types);
    }
  }
  return { all, byOwner, byName, fields };
}

/**
 * Resolver of the type projected by a Dapper `Query<T>` (spec 004, slice 6): properties of the single
 * local type `T` and of its local bases (the nearest declaration wins), keyed by lower-case name.
 */
function projectedPropertiesOf(sources: Source[], hierarchy: ReturnType<typeof indexHierarchy>,
  properties: ReturnType<typeof indexProperties>): ProjectedProperties {
  const byPath = new Map(sources.map(source => [source.path, source]));
  return (sourcePath, typeName) => {
    const source = byPath.get(sourcePath);
    if (!source) return null;
    const { hits, blocked } = hierarchy.resolve(source, typeName);
    if (blocked || hits.length !== 1) return null;
    const found = new Map<string, string>();
    const seen = new Set<ClassHit>();
    for (let level: Owner | null | undefined = hits[0]; level && !seen.has(level.owner); level = hierarchy.baseOf(level)) {
      seen.add(level.owner);
      for (const [name, target] of properties.byOwner.get(level.owner) ?? []) {
        if (!found.has(name.toLowerCase())) found.set(name.toLowerCase(), propertyId(target));
      }
    }
    return found;
  };
}

/** Node id of a property: `property:path#Class.Name` (ADR-0006). */
function propertyId(target: PropertyTarget): string {
  return makeNodeId({ kind: "property", relativePath: target.source.path, symbol: `${target.property.owner.name}.${target.property.name}` });
}

/** Per-reason tally of unresolved property accesses: access count plus accessing method ids. */
type PropertyAccessTally = Record<UnresolvedPropertyAccessReason, { count: number; methods: Set<string> }>;

/** Empty tally for `emitPropertyAccesses`. */
function newPropertyAccessTally(): PropertyAccessTally {
  return { untypedReceiver: { count: 0, methods: new Set() }, externalType: { count: 0, methods: new Set() },
    noLocalCandidate: { count: 0, methods: new Set() } };
}

/** `stats.unresolvedPropertyAccesses` from a tally (sorted sample of up to `SAMPLE_LIMIT` method ids). */
function propertyAccessStats(tally: PropertyAccessTally): Record<UnresolvedPropertyAccessReason, SampledCount> {
  return Object.fromEntries(Object.entries(tally).map(([reason, { count, methods }]) =>
    [reason, { count, sampleIds: [...methods].sort().slice(0, SAMPLE_LIMIT) }])) as Record<UnresolvedPropertyAccessReason, SampledCount>;
}

/** How the last segment of an access chain is used. */
type AccessMode = "read" | "write" | "readwrite";

/** Receiver state while walking an access chain. */
type ReceiverState = { kind: "local"; owner: Owner } | { kind: "untyped" } | { kind: "external" };

/** Prefixes after which an identifier is a type or a name, never a value access. */
const NOT_ACCESS_PREFIX = /(?:(?:\bnew|\bis|\bas|\btypeof\s*\(|\bnameof\s*\(|\bdefault\s*\(|\bsizeof\s*\(|\bclass|\bstruct|\binterface|\brecord|\benum|\bgoto)\s*|<|::)$/;

/**
 * Object/collection initializer brace that directly contains `offset` (`new T { ... }`), or `null`
 * when there is none. `type` is the created type as written, `null` when the brace has no explicit
 * type (target-typed `new() { }`, nested `P = { ... }`, collection or array initializer).
 */
function initializerAt(text: string, from: number, offset: number): { type: string | null } | null {
  let depth = 0;
  let open = -1;
  for (let i = offset - 1; i >= from; i--) {
    if (text[i] === "}") depth++;
    else if (text[i] === "{" && depth-- === 0) {
      open = i;
      break;
    }
  }
  if (open < 0) return null;
  let j = lastNonSpace(text, open - 1);
  if (text[j] === ")") {
    const paren = matchingBack(text, j, "(", ")");
    if (paren < 0) return null;
    j = lastNonSpace(text, paren - 1);
  }
  const head = text.slice(Math.max(from, j - 200), j + 1);
  const created = head.match(/\bnew(?:\s+((?:global::)?[\w.]+(?:\s*<[^;{}()]*>)?(?:\s*\[[\s,]*\])?))?$/);
  if (created) return { type: created[1] && !created[1].includes("[") ? created[1].replace(/\s+/g, "") : null };
  return /[=,([]$/.test(head) ? { type: null } : null;
}

/**
 * Element type of a sequence type as written: the single generic argument (`List<T>`,
 * `IEnumerable<T>`, `EntityTypeBuilder<T>`, `IQueryable<T>`) or the array element (`T[]`);
 * `null` for anything else (non-generic, several arguments).
 */
function elementType(type: string): string | null {
  const bare = type.replace(/\s+/g, "").replace(/\?$/, "");
  return bare.match(/^[\w.:]+<([\w.:]+\??)>$/)?.[1] ?? bare.match(/^([\w.:]+)\[\]$/)?.[1] ?? null;
}

/**
 * `reads`/`writes` method → property for one method body (spec 004, stories 1, 2, 5–9). Each access
 * chain (`a.B.C`, `this.B`, implicit `B`, `new T().B`) is walked segment by segment while the
 * receiver type is local and known: `EXTRACTED` for the property found on that type or up its local
 * base chain; `AMBIGUOUS` when the receiver has no type and exactly one local property has the name;
 * nothing for an external receiver type. The left side of `=` and an initializer member
 * (`new T { P = x }`) are writes; compound assignment (`+=`, `??=`...) is a read and a write; the
 * rest is a read (slice 3). Accesses inside lambdas belong to the enclosing method; an untyped
 * lambda parameter takes the element type of a typed local receiver (`xs.Select(p => p.B)` with
 * `List<T> xs`). One edge per access line and kind.
 *
 * @param context.bindingType declared or inferred type of a local/parameter/field in scope (`null` if untyped).
 * @param context.localBound whether a local or parameter (not a member) named `name` is in scope.
 */
function emitPropertyAccesses(context: {
  source: Source;
  caller: MethodHit;
  hierarchy: ReturnType<typeof indexHierarchy>;
  properties: ReturnType<typeof indexProperties>;
  bindingType: (name: string, offset: number) => string | null;
  localBound: (name: string, offset: number) => boolean;
  from: string;
  addEdge: (edge: GraphEdge) => void;
  tally: PropertyAccessTally;
}): void {
  const { source, caller, hierarchy, properties, from, addEdge, tally } = context;
  const text = source.text;
  const start = caller.bodyStart;
  const end = caller.bodyEnd + 1;
  const body = text.slice(start, end);
  const count = (reason: UnresolvedPropertyAccessReason) => {
    tally[reason].count++;
    tally[reason].methods.add(from);
  };
  const stateOf = (type: string | null, context: Source): ReceiverState => {
    const bare = type?.replace(/\?$/, "") ?? null;
    if (!bare || bare === "dynamic" || bare === "object" || bare === "var") return { kind: "untyped" };
    const { hits, blocked } = hierarchy.resolve(context, bare);
    if (blocked || hits.length > 1) return { kind: "untyped" };
    return hits.length === 1 ? { kind: "local", owner: hits[0] } : { kind: "external" };
  };
  /** Property `name` on `owner` or its local bases; `external` when the chain reaches a non-local base. */
  const find = (owner: Owner, name: string): { property?: PropertyTarget; field?: string; external?: boolean; member?: boolean } => {
    const seen = new Set<ClassHit>();
    for (let level: Owner | null | undefined = owner; level && !seen.has(level.owner); level = hierarchy.baseOf(level)) {
      seen.add(level.owner);
      const property = properties.byOwner.get(level.owner)?.get(name);
      if (property) return { property };
      const field = properties.fields.get(level.owner)?.get(name);
      if (field) return { field };
      if (hierarchy.methods.get(level.owner)?.has(name)) return { member: true };
      if (hierarchy.baseOf(level) === undefined) return { external: true };
    }
    return {};
  };
  const emit = (target: PropertyTarget, offset: number, write: boolean, certain: boolean) => {
    addEdge({ from, to: propertyId(target), kind: write ? "writes" : "reads", provenance: certain ? "EXTRACTED" : "AMBIGUOUS",
      evidence: { file: source.path, line: lineAt(text, offset) } });
  };
  /** Walk `segments` (name + absolute offset) from `state`; `mode` applies to the last one, the rest are reads. */
  const walk = (state: ReceiverState, segments: { name: string; offset: number }[], mode: AccessMode) => {
    for (const [i, { name, offset }] of segments.entries()) {
      const last = i === segments.length - 1 ? mode : "read";
      const emitAll = (target: PropertyTarget, certain: boolean) => {
        if (last !== "write") emit(target, offset, false, certain);
        if (last !== "read") emit(target, offset, true, certain);
      };
      if (state.kind === "untyped") {
        const candidates = properties.byName.get(name) ?? [];
        if (candidates.length === 1) emitAll(candidates[0], false);
        else if (candidates.length > 1) count("untypedReceiver");
        return;
      }
      if (state.kind === "external") {
        if (properties.byName.has(name)) count("externalType");
        return;
      }
      const found = find(state.owner, name);
      if (found.property) {
        emitAll(found.property, true);
        state = stateOf(found.property.property.type, found.property.source);
      } else if (found.field) {
        state = stateOf(found.field, state.owner.source);
      } else if (found.external) {
        if (properties.byName.has(name)) count("externalType");
        return;
      } else {
        if (!found.member) count("noLocalCandidate");
        return;
      }
    }
  };
  /** Segments of a dotted chain text starting at absolute `at`; drops a trailing call, reports a trailing `=` or compound assignment. */
  const parse = (chain: string, at: number): { segments: { name: string; offset: number }[]; mode: AccessMode } => {
    const segments = [...chain.matchAll(/[A-Za-z_]\w*/g)].map(m => ({ name: m[0], offset: at + m.index! }));
    const after = text.slice(at + chain.length, at + chain.length + 300);
    if (/^\s*(?:<[^;{}()=]*>)?\s*\(/.test(after)) segments.pop();
    const mode = /^\s*=(?![=>])/.test(after) ? "write" : /^\s*(?:\?\?|<<|>>|[-+*\/%&|^])=/.test(after) ? "readwrite" : "read";
    return { segments, mode };
  };
  /**
   * Element type of the receiver of the call that takes lambda parameter `name` (declared before
   * `at`) as argument: `recv.M(name => ...)` with `recv` typed `List<T>`/`T[]`... gives `T`.
   */
  const lambdaElementType = (name: string, at: number, depth = 0): string | null => {
    if (depth > 3) return null;
    const declarations = [...text.slice(start, at).matchAll(new RegExp(String.raw`(?:\(\s*${name}\s*\)|(?<![\w.@])${name})\s*=>`, "g"))];
    const declaration = declarations.at(-1);
    if (!declaration) return null;
    let open = lastNonSpace(text, start + declaration.index! - 1);
    if (text[open] === ",") {
      for (let level = 0; open >= start; open--) {
        if (")]}".includes(text[open])) level++;
        else if ("([{".includes(text[open]) && level-- === 0) break;
      }
    }
    if (open < start || text[open] !== "(") return null;
    const receiver = text.slice(start, open).match(/(?<![\w.@])((?:this\.)?[A-Za-z_]\w*)\s*\??\.\s*[A-Za-z_]\w*\s*(?:<[^;{}()]*>)?\s*$/)?.[1];
    if (!receiver) return null;
    const head = receiver.replace(/^this\./, "");
    const type = context.bindingType(receiver, open)
      ?? (!receiver.startsWith("this.") && context.localBound(head, open) ? lambdaElementType(head, open, depth + 1) : null);
    return type ? elementType(type) : null;
  };
  const self: Owner = { source, owner: caller.owner };
  // Chains headed by an identifier, `this` or `base`.
  for (const m of body.matchAll(/(?<![\w.@$]|::)([A-Za-z_]\w*)((?:\s*\??\.\s*[A-Za-z_]\w*)*)/g)) {
    const head = m[1];
    const at = start + m.index;
    if (NOT_ACCESS_PREFIX.test(body.slice(Math.max(0, m.index - 12), m.index))) continue;
    // The type of a cast `(T)x` is not a value access, even when a property shares its name.
    const open = lastNonSpace(text, at - 1);
    if (text[open] === "(" && castAt(text, open)?.start === at) continue;
    const { segments, mode } = parse(m[0], at);
    const write = mode === "write";
    const rest = segments.slice(1);
    if (head === "this" || head === "base") {
      const state: ReceiverState | null = head === "this" ? { kind: "local", owner: self } : (() => {
        const base = hierarchy.baseOf(self);
        return base === undefined ? { kind: "external" as const } : base ? { kind: "local" as const, owner: base } : null;
      })();
      if (state && rest.length) walk(state, rest, mode);
      continue;
    }
    if (NOT_TYPES.has(head) || !segments.length) continue;
    if (context.localBound(head, at)) {
      if (rest.length) walk(stateOf(context.bindingType(head, at) ?? lambdaElementType(head, at), source), rest, mode);
      continue;
    }
    const after = text.slice(at + m[0].length, at + m[0].length + 60);
    const next = after.match(/^\s*@?([A-Za-z_]\w*)/)?.[1];
    // `T name` declaration, generic type or named argument.
    if (!rest.length && ((next && !AFTER_EXPRESSION.has(next)) || /^(?:<|\s*(?:\?\s*[A-Za-z_]|\[\s*\]|:(?!:)))/.test(after))) continue;
    // Initializer member: a write on the created type; untyped initializers emit nothing.
    const initializer = !rest.length && write ? initializerAt(text, start, at) : null;
    if (initializer) {
      if (initializer.type) walk(stateOf(initializer.type, source), segments, "write");
      continue;
    }
    const own = find(self, head);
    if (own.property || own.field) {
      walk({ kind: "local", owner: self }, segments, mode);
      continue;
    }
    // Unbound capitalised head: a local static type, else a namespace or external type (not counted).
    if (/^[A-Z]/.test(head) && rest.length) {
      const state = stateOf(head, source);
      if (state.kind === "local") walk(state, rest, mode);
    }
  }
  // Chains on an expression result: `new T(...).B` resolves; other results are untyped receivers.
  for (const m of body.matchAll(/[)\]}]\s*\??\.\s*([A-Za-z_]\w*(?:\s*\??\.\s*[A-Za-z_]\w*)*)/g)) {
    const close = start + m.index;
    const at = start + m.index + m[0].indexOf(m[1]);
    const { segments, mode } = parse(m[1], at);
    if (!segments.length) continue;
    const created = text[close] === "]" ? null : createdTypeBefore(text, close);
    // `((T)x).B` / `(x as T).B`: the cast type is the receiver type.
    const paren = text[close] === ")" ? matchingBack(text, close, "(", ")") : -1;
    const cast = !created && paren >= start ? castExpressionType(text.slice(paren + 1, close)) : null;
    const type = created && created.start >= start ? created.type : cast;
    walk(type ? stateOf(type, source) : { kind: "untyped" }, segments, mode);
  }
}

/**
 * Absolute [start, end) ranges of the top-level arguments between `open` and `close` parentheses,
 * on masked source. A span is dropped only when it is empty in
 * the original `raw` source too (`M()`): a masked string literal is blank but still an argument.
 */
function argumentRanges(text: string, open: number, close: number, raw: string): [number, number][] {
  const ranges: [number, number][] = [];
  let depth = 0;
  let start = open + 1;
  for (let i = open + 1; i < close; i++) {
    const c = text[i];
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (c === "<" && /\w\s*$/.test(text.slice(start, i)) && /^[\w.\s,<>?[\]]*>/.test(text.slice(i + 1, close))) depth++;
    else if (c === ">" && depth > 0) depth--;
    else if (c === "," && depth === 0) {
      ranges.push([start, i]);
      start = i + 1;
    }
  }
  ranges.push([start, close]);
  return ranges.filter(([s, e]) => raw.slice(s, e).trim());
}

/** Qualified name of a supported top-level declaration. */
function qualifiedName(source: Source, owner: ClassHit): string {
  return source.namespace ? `${source.namespace}.${owner.name}` : owner.name;
}

const PRIMITIVES = new Map([
  ["bool", "Boolean"], ["string", "String"], ["char", "Char"], ["int", "Int32"],
  ["long", "Int64"], ["short", "Int16"], ["byte", "Byte"], ["double", "Double"],
  ["float", "Single"], ["decimal", "Decimal"], ["uint", "UInt32"], ["ulong", "UInt64"],
  ["sbyte", "SByte"], ["ushort", "UInt16"], ["object", "Object"],
]);

/** Classify supported positional calls and keep unfamiliar conversions uncertain. */
function applicability(method: MethodHit, args: (string | null)[] | null): "exact" | "possible" | "no" {
  if (args !== null && !arityFits(method, args.length, false)) return "no";
  if (method.generic || args === null) return "possible";
  const parameters = method.parameters.trim() ? method.parameters.split(",") : [];
  const simple = parameters.map(parameter => parameter.trim().match(/^([\w.]+)\s+\w+$/)?.[1]);
  if (simple.some(type => !type || !TYPE_NAME.test(type))) return "possible";
  if (args.length !== simple.length) return "no";
  let exact = true;
  for (const [index, arg] of args.entries()) {
    const from = arg ? PRIMITIVES.get(arg) : undefined;
    const to = PRIMITIVES.get(simple[index]!);
    if (from && from === to) continue;
    if (from && to && to !== "Object" && (["String", "Boolean"].includes(from) || ["String", "Boolean"].includes(to))) return "no";
    exact = false;
  }
  return exact ? "exact" : "possible";
}

/**
 * Whether `count` positional arguments fit the declared parameters (spec 002, stories 42/44):
 * optional parameters (`= value`) and a trailing `params` array widen the accepted range.
 * With `viaReceiver`, an extension method's `this` parameter is supplied by the receiver.
 */
function arityFits(method: MethodHit, count: number, viaReceiver: boolean): boolean {
  let parameters = splitTopLevel(method.parameters).map(parameter => parameter.replace(/^(?:\[[^\]]*\]\s*)+/, ""));
  if (viaReceiver && /^this\s/.test(parameters[0] ?? "")) parameters = parameters.slice(1);
  const variadic = /^params\s/.test(parameters.at(-1) ?? "");
  const fixed = variadic ? parameters.slice(0, -1) : parameters;
  const required = fixed.filter(parameter => !parameter.includes("=")).length;
  return count >= required && (variadic || count <= fixed.length);
}

/** Select within the nearest applicable declaration level, preserving uncertainty across levels. */
function resolveBaseCall(
  hierarchy: ReturnType<typeof indexHierarchy>, caller: Owner, name: string, args: (string | null)[] | null,
): CallResolution {
  const seen = new Set([caller.owner]);
  const levels: { exact: Target[]; possible: Target[]; blocked: boolean }[] = [];
  let next = hierarchy.baseOf(caller);
  while (next && !seen.has(next.owner)) {
    const exact: Target[] = [];
    const possible: Target[] = [];
    seen.add(next.owner);
    for (const target of hierarchy.methods.get(next.owner)?.get(name) ?? []) {
      const modifiers = target.method.modifiers;
      const visible = modifiers.some(modifier => ["public", "protected", "internal"].includes(modifier));
      if (!visible || modifiers.includes("static")) continue;
      const applicabilityResult = applicability(target.method, args);
      if (applicabilityResult === "no") continue;
      const publicOrProtected = modifiers.includes("public") || modifiers.includes("protected");
      const uncertainAccess = (!publicOrProtected || modifiers.includes("private")) && target.source !== caller.source;
      const bucket = applicabilityResult === "exact" && !uncertainAccess && !modifiers.includes("abstract") ? exact : possible;
      bucket.push(target);
    }
    const blocker = hierarchy.blockers.get(next.owner)?.get(name);
    levels.push({ exact, possible, blocked: blocker !== undefined });
    if (blocker === true) break;
    next = hierarchy.baseOf(next);
  }
  const targets: Target[] = [];
  let blocked = false;
  for (const level of levels) {
    blocked ||= level.blocked;
    if (next === null && !blocked && targets.length === 0 && level.exact.length === 1 && level.possible.length === 0) {
      return { targets: level.exact, certain: true };
    }
    targets.push(...level.exact, ...level.possible);
    if (level.exact.length) break;
  }
  return { targets, certain: false };
}

/** Typed parameters; values remain internal and never enter GraphDocument. */
function typedBindings(text: string, start: number, end: number): Binding[] {
  const re = new RegExp(String.raw`\b(${TYPE})\s+([A-Za-z_]\w*)\s*(?=[,)=;{]|$)`, "g");
  // Split on top-level commas first: `List<A> a, B<C> b` would otherwise match as one generic type.
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    if ("<([".includes(text[i])) depth++;
    else if (">)]".includes(text[i])) depth = Math.max(0, depth - 1);
    else if (text[i] === "," && depth === 0) {
      parts.push(text.slice(from, i));
      from = i + 1;
    }
  }
  parts.push(text.slice(from));
  return parts.flatMap(part => [...part.matchAll(re)]).filter(m => !NON_METHODS.has(m[1])).map(m => ({
    name: m[2], type: m[1] === "var" ? null : m[1].replace(/\s+/g, ""), start, end,
  }));
}

/** End of the lexical block containing an offset. */
function scopeEnd(text: string, offset: number, fallback: number): number {
  const stack: number[] = [];
  for (let i = 0; i < offset; i++) {
    if (text[i] === "{") stack.push(i);
    if (text[i] === "}") stack.pop();
  }
  return stack.length ? matching(text, stack[stack.length - 1]) : fallback;
}

/** Find the end of a lambda expression without crossing its enclosing argument. */
function expressionEnd(text: string, start: number, fallback: number): number {
  let depth = 0;
  for (let i = start; i < fallback; i++) {
    if (depth === 0 && /[;,)}]/.test(text[i])) return i;
    if (text[i] === "(" || text[i] === "[") depth++;
    if (text[i] === ")" || text[i] === "]") depth--;
  }
  return fallback;
}

/** Nested function/lambda parameters shadow outer variables only inside their body. */
function nestedBindings(body: string, bodyStart: number): Binding[] {
  const bindings: Binding[] = [];
  const add = (parameters: string, start: number, end: number) => {
    const typed = typedBindings(parameters, start, end);
    bindings.push(...typed);
    for (const parameter of parameters.split(",")) {
      const name = parameter.trim();
      if (/^[A-Za-z_]\w*$/.test(name) && !typed.some(b => b.name === name)) {
        bindings.push({ name, type: null, start, end });
      }
    }
  };
  const re = new RegExp(String.raw`(?:\(([^()]*)\)|\b([A-Za-z_]\w*))\s*=>|\b(?:${TYPE})\s+([A-Za-z_]\w*)\s*\(([^()]*)\)\s*(?=\{)|\bdelegate\s*\(([^()]*)\)\s*(?=\{)`, "g");
  for (const m of body.matchAll(re)) {
    let start = m.index + m[0].length;
    while (/\s/.test(body[start] ?? "") && start < body.length) start++;
    const end = body[start] === "{" ? matching(body, start) : expressionEnd(body, start, body.length);
    if (end < 0) continue;
    add(m[1] ?? m[2] ?? m[4] ?? m[5], bodyStart + start - 1, bodyStart + end);
    if (m[3]) bindings.push({ name: m[3], type: null,
      start: bodyStart, end: bodyStart + body.length });
  }
  return bindings;
}

/**
 * Conservative C# structural extractor. Resolves supported lexical types;
 * unresolved dispatch stays ambiguous rather than choosing a homonym.
 */
export class DotnetAstExtractor implements Extractor {
  readonly id = "dotnet-ast";
  readonly version = "0.5.0";

  constructor(private readonly options: DotnetAstExtractorOptions) {}

  async fingerprint(): Promise<string> {
    return fingerprintDotnetSources(this.options.boundRoot);
  }

  async extract(input: { repoKey: string; rootLabel: string }): Promise<GraphDocument> {
    const root = resolve(this.options.boundRoot);
    const sources: Source[] = listSourceFiles(root).sort().map(abs => {
      const raw = readFileSync(abs, "utf8");
      const text = maskLiterals(raw);
      const classes = extractClasses(text, raw);
      return { path: rel(root, abs), text, raw, classes, methods: extractMethods(text, raw, classes),
        namespace: extractNamespace(text), usings: extractUsings(text) };
    });
    const projects = readProjects(root);
    const testSources = new Set(sources.filter(source => isTestSource(source, projects)));
    const nodeMap = new Map<string, GraphNode>();
    const edgeMap = new Map<string, GraphEdge>();
    const fileId = (source: Source) => makeNodeId({ kind: "file", relativePath: source.path, symbol: source.path.split("/").pop()! });
    const classId = (source: Source, cls: ClassHit) => makeNodeId({ kind: "class", relativePath: source.path, symbol: cls.name });
    const methodId = (source: Source, method: MethodHit) => makeNodeId({ kind: "method", relativePath: source.path, symbol: method.name });
    const addEdge = (edge: GraphEdge) => {
      edgeMap.set(JSON.stringify(edge), edge);
    };
    const addNode = (id: string, kind: GraphNode["kind"], name: string, source: Source, line: number,
      attributes: NodeAttribute[] = []) => {
      const node: GraphNode = nodeMap.get(id) ?? { id, kind, name, location: { file: source.path, line }, language: "csharp",
        ...(kind !== "file" && testSources.has(source) ? { testCode: true } : {}) };
      nodeMap.set(id, node);
      // Collapsed ids (partial types, overloads) carry the union of their declarations' attributes.
      for (const attribute of attributes) {
        const known = node.attributes ?? [];
        if (!known.some(other => JSON.stringify(other) === JSON.stringify(attribute))) node.attributes = [...known, attribute];
      }
    };
    for (const source of sources) {
      addNode(fileId(source), "file", source.path.split("/").pop()!, source, 1);
      for (const cls of source.classes) {
        addNode(classId(source, cls), "class", cls.name, source, cls.line, cls.attributes);
        addEdge({ from: fileId(source), to: classId(source, cls), kind: "contains", provenance: "EXTRACTED", evidence: { file: source.path, line: cls.line } });
      }
      for (const method of source.methods) {
        addNode(methodId(source, method), "method", method.name, source, method.line, method.attributes);
        addEdge({ from: classId(source, method.owner), to: methodId(source, method), kind: "method", provenance: "EXTRACTED", evidence: { file: source.path, line: method.line } });
      }
    }
    const reachable = (source: Source) => sources.filter(other => other === source ||
      (other.namespace !== null && (source.namespace === other.namespace || source.usings.includes(other.namespace))));
    // File pairs the former namespace expansion linked (`imports` INFERRED), now only counted.
    const namespaceImportsSkipped = sources.reduce((count, source) => count + reachable(source).length - 1, 0);
    const hierarchy = indexHierarchy(sources);
    // Spec 004 slice 2: property nodes (`contains` class → property) and the access tally.
    const properties = indexProperties(sources);
    for (const target of properties.all) {
      const id = propertyId(target);
      addNode(id, "property", target.property.name, target.source, target.property.line);
      nodeMap.get(id)!.declaredType ??= target.property.type;
      addEdge({ from: classId(target.source, target.property.owner), to: id, kind: "contains", provenance: "EXTRACTED",
        evidence: { file: target.source.path, line: target.property.line } });
    }
    const propertyAccesses = newPropertyAccessTally();
    const unresolvedTypeUses = emitTypeUseImports(sources, hierarchy, fileId, addEdge);
    const unresolvedBases = emitTypeRelations(sources, hierarchy, classId, methodId, addEdge);
    const requestHandlers = indexRequestHandlers(sources, hierarchy);
    /**
     * Request → handler links, one per (caller, `Handle`) pair (ADR-0004). Evidence: the first call
     * taking the request as its first argument (delivery APIs take the request first; logs take a
     * template first), else the first occurrence. `AMBIGUOUS` wins over `INFERRED` within a pair.
     */
    const requestDispatches = new Map<string, { edge: GraphEdge; firstArgument: boolean }>();
    const addRequestDispatch = (edge: GraphEdge, firstArgument: boolean) => {
      const key = `${edge.from}|${edge.to}`;
      const previous = requestDispatches.get(key);
      if (!previous) {
        requestDispatches.set(key, { edge, firstArgument });
        return;
      }
      if (edge.provenance === "AMBIGUOUS") previous.edge.provenance = "AMBIGUOUS";
      if (firstArgument && !previous.firstArgument) {
        requestDispatches.set(key, { edge: { ...edge, provenance: previous.edge.provenance }, firstArgument });
      }
    };
    // Call sites that emit no `calls` edge, by reason (spec 002, story 48).
    const unresolvedCalls: Record<UnresolvedCallReason, number> =
      { untypedReceiver: 0, externalType: 0, noLocalCandidate: 0, discardedIncompatible: 0 };
    // Multiple declarations can share a v1 ID (overloads / classes in one file).
    // Never use that lossy ID as proof of a unique declaration.
    const idCounts = new Map<string, number>();
    for (const source of sources) for (const method of source.methods) {
      const id = methodId(source, method);
      idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
    }
    for (const source of sources) {
      const accessible = reachable(source);
      const candidates = (name: string): Target[] => accessible.flatMap(s =>
        s.methods.filter(m => m.name === name).map(method => ({ source: s, method })));
      for (const caller of source.methods) {
        if (source.text[caller.bodyStart] === ";") continue;
        const text = source.text;
        const body = text.slice(caller.bodyStart, caller.bodyEnd + 1);
        const classBody = text.slice(caller.owner.bodyStart + 1, caller.owner.bodyEnd);
        const classDepths = depths(classBody);
        const fields: Binding[] = [];
        const fieldRe = new RegExp(String.raw`\b${MODIFIERS}(${TYPE})\s+([A-Za-z_]\w*)\s*(?=[;={])`, "g");
        for (const m of classBody.matchAll(fieldRe)) {
          if (classDepths[m.index] !== 0 || NON_METHODS.has(m[1])) continue;
          fields.push({ name: m[2], type: m[1], start: caller.owner.bodyStart, end: caller.owner.bodyEnd });
        }
        const bindings = [...fields, ...typedBindings(caller.parameters, caller.bodyStart, caller.bodyEnd),
          ...nestedBindings(body, caller.bodyStart)];
        const localRe = new RegExp(String.raw`\b(${TYPE})\s+([A-Za-z_]\w*)\s*(=|(?=;|\)|in\b))`, "g");
        for (const m of body.matchAll(localRe)) {
          if (NON_METHODS.has(m[1])) continue;
          const prefix = body.slice(0, m.index);
          // Lambda/local-function parameters are scoped by nestedBindings instead.
          if (m[3] !== "=" && body[m.index + m[0].length] === ")" && !/\bout\s*$/.test(prefix)) continue;
          const offset = caller.bodyStart + m.index;
          let end = scopeEnd(text, offset, caller.bodyEnd);
          // Header variables belong to the following statement, not its parent block.
          if (/\b(?:foreach|catch|for|using)\s*\(\s*$/.test(prefix)) {
            const close = matching(body, prefix.lastIndexOf("("), "(", ")");
            let statement = close + 1;
            while (statement < body.length && /\s/.test(body[statement])) statement++;
            end = caller.bodyStart + (body[statement] === "{" ? matching(body, statement) : expressionEnd(body, statement, body.length));
          }
          const valueStart = offset + m[0].length;
          const valueEnd = m[3] === "=" ? text.indexOf(";", valueStart) : -1;
          bindings.push({ name: m[2], type: m[1] === "var" ? null : m[1],
            valueStart: valueEnd >= 0 ? valueStart : undefined, valueEnd,
            start: offset, end });
        }
        const bindingType = (name: string, offset: number, depth: number): string | null => {
          if (depth > 6) return null;
          const explicitField = name.startsWith("this.");
          const symbol = explicitField ? name.slice(5) : name;
          const available = (explicitField ? fields : bindings).filter(b => b.name === symbol && b.start < offset && offset <= b.end);
          const binding = available.sort((a, b) => b.start - a.start)[0];
          if (!binding) return null;
          if (binding.type) return binding.type;
          // A later assignment invalidates initializer-based inference.
          const since = text.slice(binding.start, offset);
          const reassignment = new RegExp(String.raw`\b${symbol}\s*=(?!=)`, "g");
          if ([...since.matchAll(reassignment)].length > (binding.valueStart === undefined ? 0 : 1)) return null;
          if (binding.valueStart === undefined) return null;
          return expressionType(text.slice(binding.valueStart, binding.valueEnd),
            source.raw.slice(binding.valueStart, binding.valueEnd), binding.start, depth + 1);
        };
        /**
         * Local types named by a receiver type. A `global::` name, or any name with `verify`, goes
         * through the hierarchy lookup; otherwise (or when `verify` finds nothing for a relative
         * name) every accessible type with that simple or qualified name is a candidate owner.
         */
        const receiverOwners = (type: string, verify: boolean): Owner[] => {
          const absolute = type.startsWith("global::");
          const verified = verify || absolute ? hierarchy.lookup({ source, owner: caller.owner }, type) : undefined;
          if (verified) return [verified];
          if (absolute) return [];
          return accessible.flatMap(s => s.classes.filter(c =>
            type.includes(".") ? qualifiedName(s, c) === type : c.name === type).map(owner => ({ source: s, owner })));
        };
        /**
         * `dispatches` caller → each distinct target id: `INFERRED` with a single target and unique
         * ids on both ends, `AMBIGUOUS` otherwise. Evidence: line of `offset`.
         */
        const emitDispatches = (targets: Target[], offset: number, sink: (edge: GraphEdge) => void = addEdge) => {
          const from = methodId(source, caller);
          const ids = new Set(targets.map(target => methodId(target.source, target.method)));
          const certain = ids.size === 1 && idCounts.get([...ids][0]) === 1 && idCounts.get(from) === 1;
          for (const to of ids) {
            sink({ from, to, kind: "dispatches", provenance: certain ? "INFERRED" : "AMBIGUOUS",
              evidence: { file: source.path, line: lineAt(text, offset) } });
          }
        };
        const resolveCall = (receiver: string | undefined, name: string, offset: number, depth = 0,
          args: (string | null)[] | null = null): CallResolution => {
          if (receiver === "base") {
            const resolved = resolveBaseCall(hierarchy, { source, owner: caller.owner }, name, args);
            if (!resolved.targets.length && !hierarchy.baseOf({ source, owner: caller.owner })) {
              resolved.unresolved = { reason: "externalType" };
            }
            return resolved;
          }
          const all = candidates(name);
          if (!receiver || receiver === "this") {
            const local = source.methods.filter(m => m.owner === caller.owner && m.name === name)
              .map(method => ({ source, method }));
            const shadowed = !receiver && bindings.some(b => b.name === name && b.start < offset && offset <= b.end);
            if (shadowed) return { targets: all, certain: false, unresolved: { reason: "noLocalCandidate" } };
            return { targets: local, certain: local.length === 1 };
          }
          const declared = bindingType(receiver, offset, depth + 1);
          const rootName = receiver.split(".")[0];
          const rootBinding = bindings.some(b => b.name === rootName && b.start < offset && offset <= b.end);
          if (declared === null && receiver.includes(".") && rootBinding) {
            return { targets: all, certain: false, unresolved: { reason: "untypedReceiver" } };
          }
          const absolute = declared?.startsWith("global::") ?? false;
          const owners = receiverOwners(absolute ? declared! : (declared ?? receiver).replace(/\?$/, ""), false);
          const targets = owners.flatMap(o => o.source.methods.filter(m => m.owner === o.owner && m.name === name)
            .map(method => ({ source: o.source, method })));
          // An unknown receiver is not a static type merely because its name matches a class.
          const staticReceiver = declared === null && /^[A-Z]/.test(receiver) &&
            !rootBinding;
          if (!owners.length) {
            // Declared (or capitalized, unbound: static) type outside the checkout vs. unknown receiver.
            const external = declared !== null || (!rootBinding && /^[A-Z]/.test(receiver));
            return { targets: all, certain: false, unresolved: { reason: external ? "externalType" : "untypedReceiver" } };
          }
          return { targets,
            certain: (declared !== null || staticReceiver) && owners.length === 1 && targets.length === 1 };
        };
        /**
         * Receiver given by an explicit creation expression. The type resolves through the
         * hierarchy lookup; an unverifiable local homonym stays ambiguous and an external
         * type yields no edge (never a local method merely sharing the member name).
         */
        const resolveCreated = (type: string, name: string): CallResolution => {
          const verified = hierarchy.lookup({ source, owner: caller.owner }, type);
          const bare = type.replace(/\s*<.*$/, "").replace(/^global::/, "");
          const arity = type.includes("<") ? genericArity(type.slice(type.indexOf("<") + 1, -1)) : 0;
          const owners = verified ? [verified] : accessible.flatMap(s => s.classes.filter(c =>
            c.arity === arity && (bare.includes(".") ? qualifiedName(s, c) === bare : c.name === bare),
          ).map(owner => ({ source: s, owner })));
          const targets = owners.filter(o => o.owner.kind !== "interface").flatMap(o =>
            o.source.methods.filter(m => m.owner === o.owner && m.name === name).map(method => ({ source: o.source, method })));
          return { targets, certain: Boolean(verified) && targets.length === 1,
            unresolved: owners.length ? undefined : { reason: "externalType" } };
        };
        const argumentTypes = (masked: string, raw: string, offset: number, depth: number): (string | null)[] | null => {
          if (/[()[\]{}<>:]/.test(masked)) return null;
          if (!raw.trim()) return [];
          let start = 0;
          return masked.split(",").map(part => {
            const value = part.trim();
            const literal = raw.slice(start, start + part.length).trim();
            start += part.length + 1;
            // An interpolated string keeps its hole code after masking (`$"{1}"` → `1`): type it from the raw source.
            if (/^(?:\$+@?|@\$+)"/.test(literal)) return "string";
            if (/^(?:true|false)$/.test(value)) return "bool";
            if (/^\d{1,9}$/.test(value)) return "int";
            if (/^\d{1,18}[lL]$/.test(value)) return "long";
            if (!value && /^(?:"(?:[^"\\\r\n]|\\.)*"|@"(?:[^"]|"")*")$/.test(literal)) return "string";
            if (/^(?:this\.)?[A-Za-z_]\w*$/.test(value)) return bindingType(value, offset, depth + 1);
            return null;
          });
        };
        const expressionType = (expression: string, raw: string, offset: number, depth: number): string | null => {
          if (depth > 6) return null;
          const prefix = expression.match(/^\s*(?:await\s+)?/)![0];
          const awaited = prefix.includes("await");
          const value = expression.slice(prefix.length).trimEnd();
          const created = value.match(new RegExp(String.raw`^new\s+(${TYPE})\s*[({]`));
          if (created) return created[1];
          const cast = castExpressionType(value);
          if (cast) return cast;
          const service = value.match(/(?:^|\.)GetRequiredService\s*<\s*([A-Za-z_][\w.]*)\s*>\s*\(\s*\)$/);
          if (service) return service[1];
          const call = value.match(/^(?:([A-Za-z_][\w.]*)\s*\.)?([A-Za-z_]\w*)\s*\(([^;]*)\)$/);
          if (!call) return null;
          const args = call[1] === "base"
            ? argumentTypes(call[3], raw.slice(prefix.length + value.indexOf("(") + 1, prefix.length + value.length - 1), offset, depth)
            : null;
          const resolved = resolveCall(call[1], call[2], offset, depth + 1, args);
          if (!resolved.certain || resolved.targets.length !== 1) return null;
          const target = resolved.targets[0];
          if (idCounts.get(methodId(target.source, target.method)) !== 1 ||
              idCounts.get(methodId(source, caller)) !== 1) return null;
          const declared = target.method.returnType;
          const result = awaited ? declared.match(/^(?:System\.Threading\.Tasks\.)?(?:Task|ValueTask)<(.+)>$/)?.[1] : declared;
          if (!result || call[1] !== "base") return result ?? null;
          const returned = hierarchy.lookup({ source: target.source, owner: target.method.owner }, result);
          return returned ? `global::${qualifiedName(returned.source, returned.owner)}` : null;
        };
        /**
         * Request → handler (ADR-0002): an argument whose static type resolves to a local request
         * with local handlers yields `dispatches` caller → `Handle`, whatever the delivery receiver.
         * `INFERRED` with one handler; `AMBIGUOUS` with several or a collapsed id. Evidence: call line.
         */
        const emitRequestDispatches = (open: number, close: number, offset: number) => {
          if (!requestHandlers.size) return;
          for (const [start, end] of argumentRanges(text, open, close, source.raw)) {
            // Masked literals leave blank ranges, so "first" is read on the raw source.
            const firstArgument = !source.raw.slice(open + 1, start).trim();
            const value = text.slice(start, end).trim();
            let type: string | null = null;
            if (/^(?:this\.)?[A-Za-z_]\w*$/.test(value)) type = bindingType(value, offset, 1);
            else if (/^new\s/.test(value)) {
              const created = createdTypeBefore(text, lastNonSpace(text, end - 1));
              if (created && created.start === start + text.slice(start, end).search(/\S/)) type = created.type;
            }
            if (!type) continue;
            const request = hierarchy.lookup({ source, owner: caller.owner }, type.replace(/\?$/, ""));
            const handlers = (request ? requestHandlers.get(request.owner) ?? [] : [])
              .filter(target => target.method !== caller);
            emitDispatches(handlers, offset, edge => addRequestDispatch(edge, firstArgument));
          }
        };
        /**
         * Method group (spec 002): an identifier or member access without argument list, used as a
         * call argument or on the right of `+=`, yields `dispatches` caller → referenced method.
         * `INFERRED` with one local target; `AMBIGUOUS` with several or a collapsed id; nothing when
         * it does not resolve. Evidence: line of the expression.
         */
        const emitMethodGroup = (expression: string, offset: number) => {
          const group = expression.trim().match(/^(?:[A-Za-z_]\w*\s*:(?!:)\s*)?(?:((?:this|[A-Za-z_]\w*)(?:\s*\.\s*[A-Za-z_]\w*)*?)\s*\.\s*)?([A-Za-z_]\w*)$/);
          if (!group) return;
          const receiver = group[1]?.replace(/\s+/g, "");
          const name = group[2];
          const bound = (symbol: string) => bindings.some(b => b.name === symbol && b.start < offset && offset <= b.end);
          let targets: Target[];
          if (!receiver || receiver === "this") {
            // A local, parameter, field or property with the same name is a value, not a method group.
            if (receiver === "this" ? fields.some(f => f.name === name) : bound(name)) return;
            targets = source.methods.filter(m => m.owner === caller.owner && m.name === name).map(method => ({ source, method }));
          } else {
            const declared = bindingType(receiver, offset, 1);
            // An untyped receiver does not resolve; a capitalised unbound name is a static type.
            if (declared === null && (!/^[A-Z]/.test(receiver) || bound(receiver.split(".")[0]))) return;
            targets = receiverOwners((declared ?? receiver).replace(/\?$/, ""), true).flatMap(o => o.source.methods.filter(m => m.owner === o.owner && m.name === name)
              .map(method => ({ source: o.source, method })));
          }
          emitDispatches(targets, offset);
        };
        emitPropertyAccesses({ source, caller, hierarchy, properties, from: methodId(source, caller), addEdge,
          tally: propertyAccesses, bindingType: (name, offset) => bindingType(name, offset, 1),
          localBound: (name, offset) => bindings.some(b => !fields.includes(b) && b.name === name && b.start < offset && offset <= b.end) });
        for (const subscription of body.matchAll(/\+=\s*([A-Za-z_][\w.\s]*?)\s*;/g)) {
          const start = subscription.index + subscription[0].indexOf(subscription[1]);
          emitMethodGroup(subscription[1], caller.bodyStart + start);
        }
        const callRe = /(?:(\b(?:this\.)?[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s*(?:\?\.|\.)\s*)?\b([A-Za-z_]\w*)\s*(?:<[^;{}()]+>)?\s*\(/g;
        for (const call of body.matchAll(callRe)) {
          const name = call[2];
          if (NON_METHODS.has(name)) continue;
          if (call[1] === "base" && call[0].includes("?.")) continue;
          const offset = caller.bodyStart + call.index;
          // Do not treat a local-function declaration or constructor as an invocation.
          const prefix = body.slice(Math.max(0, call.index - 40), call.index);
          const open = offset + call[0].lastIndexOf("(");
          const close = matching(text, open, "(", ")");
          if (close > open) for (const [start, end] of argumentRanges(text, open, close, source.raw)) {
            emitMethodGroup(text.slice(start, end), start + text.slice(start, end).search(/\S/));
          }
          if (/\bnew\s*$/.test(prefix)) continue;
          if (close > open) emitRequestDispatches(open, close, offset);
          // `new T(...).M()`: the created object is a typed receiver; other member chains stay unsupported.
          let created: { type: string; start: number } | null = null;
          if (/(?:\.|::)\s*$/.test(prefix)) {
            const dot = lastNonSpace(text, offset - 1);
            // Member of another expression (call result, `?.` chain) or alias-qualified (`alias::M()`,
            // `alias::T.M()`, `global::T.M()`): the extractor has no receiver type.
            if (call[1] || text[dot] !== "." || text[dot - 1] === "?" || text[dot - 1] === ":") {
              unresolvedCalls.untypedReceiver++;
              continue;
            }
            created = createdTypeBefore(text, lastNonSpace(text, dot - 1));
            if (!created || created.start < caller.bodyStart) {
              unresolvedCalls.untypedReceiver++;
              continue;
            }
          }
          if (close < 0) continue;
          const after = text.slice(close + 1).trimStart();
          if (!call[1] && !created && (after.startsWith("{") || after.startsWith("=>"))) continue;
          const args = call[1] === "base" && !/[<?]/.test(call[0])
            ? argumentTypes(text.slice(open + 1, close), source.raw.slice(open + 1, close), offset, 0) : null;
          const resolved = created ? resolveCreated(created.type, name) : resolveCall(call[1], name, offset, 0, args);
          const homonyms = resolved.targets.length;
          if (resolved.unresolved) {
            // Spec 002 (stories 42-44): name-only homonyms must fit the call's arity and generic arguments.
            const count = argumentRanges(text, open, close, source.raw).length;
            const explicitGenerics = /<[^;{}()]+>\s*\($/.test(call[0]);
            const types = argumentTypes(text.slice(open + 1, close), source.raw.slice(open + 1, close), offset, 0);
            resolved.targets = resolved.targets.filter(target => {
              if (!arityFits(target.method, count, Boolean(call[1]))) return false;
              if (explicitGenerics && !target.method.generic) return false;
              // Same classification as `base.M(...)`; an extension's `this` parameter shifts positions.
              const extension = Boolean(call[1]) && /^this\s/.test(splitTopLevel(target.method.parameters)[0] ?? "");
              return extension || applicability(target.method, types) !== "no";
            });
          }
          if (!resolved.targets.length) {
            unresolvedCalls[homonyms ? "discardedIncompatible" : resolved.unresolved?.reason ?? "noLocalCandidate"]++;
          }
          for (const target of resolved.targets) {
            const unique = idCounts.get(methodId(target.source, target.method)) === 1 &&
              idCounts.get(methodId(source, caller)) === 1;
            addEdge({ from: methodId(source, caller), to: methodId(target.source, target.method), kind: "calls",
              provenance: resolved.certain && unique ? "EXTRACTED" : "AMBIGUOUS",
              evidence: { file: source.path, line: lineAt(text, offset) } });
          }
        }
      }
    }
    for (const { edge } of requestDispatches.values()) addEdge(edge);
    // Spec 004, slice 5: Dapper SQL → table/column nodes and INFERRED reads/writes.
    const dapper = extractDapperSql(sources.map(source => ({ ...source,
      methods: source.methods.map(method => ({ ...method, id: methodId(source, method) })) })), this.options.dapperCommandMethods,
      projectedPropertiesOf(sources, hierarchy, properties));
    for (const node of dapper.nodes) if (!nodeMap.has(node.id)) nodeMap.set(node.id, node);
    for (const edge of dapper.edges) addEdge(edge);
    // Spec 004, slice 4: EF Core configurations → EXTRACTED maps_to (entity → table, property → column).
    const ef = extractEfCoreMappings(sources, {
      lookup: (source, cls, reference) => {
        const hit = hierarchy.lookup({ source, owner: cls }, reference);
        return hit && { source: hit.source, cls: hit.owner };
      },
      classId,
      property: (entity, name) => {
        const seen = new Set<ClassHit>();
        for (let level: Owner | null | undefined = { source: entity.source, owner: entity.cls };
          level && !seen.has(level.owner); level = hierarchy.baseOf(level)) {
          seen.add(level.owner);
          const target = properties.byOwner.get(level.owner)?.get(name);
          if (target) return propertyId(target);
        }
        return undefined;
      },
    });
    for (const node of ef.nodes) {
      const known = nodeMap.get(node.id);
      if (!known) nodeMap.set(node.id, node);
      else {
        if (node.owner) known.owner ??= node.owner;
        if (node.columnType) known.columnType ??= node.columnType;
      }
    }
    // A declared mapping supersedes the INFERRED `contains` the Dapper SQL may have added for the pair,
    // whatever its evidence: matched by (from, to, kind), not by the whole edge.
    const declared = new Set(ef.edges.filter(edge => edge.kind === "contains").map(edge => `${edge.from}|${edge.to}`));
    for (const [key, edge] of edgeMap) {
      if (edge.kind === "contains" && edge.provenance === "INFERRED" && declared.has(`${edge.from}|${edge.to}`)) edgeMap.delete(key);
    }
    for (const edge of ef.edges) addEdge(edge);
    const nodes = [...nodeMap.values()];
    const edges = [...edgeMap.values()];
    const withoutCalls = classifyMethodsWithoutCalls(sources, hierarchy, methodId, edges,
      new Set([...DEFAULT_ENTRYPOINT_ATTRIBUTES, ...this.options.entrypointAttributes ?? []].map(normalizeAttributeName)));
    return { schemaVersion: GRAPH_SCHEMA_VERSION, target: { repoKey: input.repoKey, rootLabel: input.rootLabel },
      builtAt: new Date().toISOString(), sourceFingerprint: fingerprintDotnetSources(root),
      extractorId: this.id, extractorVersion: this.version, nodes, edges,
      stats: { nodeCount: nodes.length, edgeCount: edges.length, unresolvedBases, unresolvedCalls,
        namespaceImportsSkipped, unresolvedTypeUses, unresolvedPropertyAccesses: propertyAccessStats(propertyAccesses),
        dispatchLinks: edges.filter(edge => edge.kind === "dispatches").length, ...withoutCalls,
        productionMethodsWithoutTestPath: productionMethodsWithoutTestPath(nodes, edges,
          this.options.testPathMaxDepth ?? DEFAULT_TEST_PATH_MAX_DEPTH),
        unparsedSql: dapper.unparsedSql } };
  }
}
