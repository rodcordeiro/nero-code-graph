/**
 * Shared C# text helpers for the dotnet extractor and its `dotnet/` modules. Every function works
 * on source already masked by `maskLiterals` (literals and comments blanked, offsets aligned with the
 * raw text) unless a parameter says otherwise. Pure functions: same input, same output; no I/O.
 */

/** 1-based line of `offset` in `text` (offsets past the end count up to the last line). */
export function lineAt(text: string, offset: number): number {
  let line = 1;
  const end = Math.min(offset, text.length);
  for (let i = 0; i < end; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

/** Index of the `close` delimiter balancing `text[openIdx]` (an `open`), or -1. */
export function matching(text: string, openIdx: number, open: string, close: string): number {
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    if (text[i] === open) depth++;
    else if (text[i] === close && --depth === 0) return i;
  }
  return -1;
}

/** Index of the `open` delimiter balancing `text[closeIdx]` (a `close`), scanning backwards, or -1. */
export function matchingBack(text: string, closeIdx: number, open: string, close: string): number {
  let depth = 0;
  for (let i = closeIdx; i >= 0; i--) {
    if (text[i] === close) depth++;
    else if (text[i] === open && --depth === 0) return i;
  }
  return -1;
}

/** Index of the last non-whitespace character at or before `idx` (-1 when none). */
export function lastNonSpace(text: string, idx: number): number {
  while (idx >= 0 && /\s/.test(text[idx])) idx--;
  return idx;
}

/** Split at top-level commas, respecting generic, call and index brackets; parts trimmed, empty ones dropped. */
export function splitTopLevel(list: string): string[] {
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
 * Absolute `[start, end)` spans of the top-level arguments between the `open` and `close`
 * parentheses of masked `text`. A `<` right after a word opens a generic argument list when a type-ish
 * run reaches its `>` (`new List<int, string>()` stays one argument). A span is dropped only when it
 * is blank in `raw` too (`M()`): a masked string literal is blank in `text` but still an argument.
 */
export function argumentSpans(text: string, raw: string, open: number, close: number): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  let depth = 0;
  let angle = 0;
  let start = open + 1;
  for (let i = open + 1; i < close; i++) {
    const c = text[i];
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (c === "<" && /\w\s*$/.test(text.slice(start, i)) && /^[\w.\s,<>?[\]]*>/.test(text.slice(i + 1, close))) angle++;
    else if (c === ">" && angle > 0) angle--;
    else if (c === "," && depth === 0 && angle === 0) {
      spans.push([start, i]);
      start = i + 1;
    }
  }
  spans.push([start, close]);
  return spans.filter(([s, e]) => raw.slice(s, e).trim());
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

/** Initializer span of a `const string` / `static readonly string` field named `name` in the body of `cls`. */
export function constantField(source: { text: string }, cls: { bodyStart: number; bodyEnd: number }, name: string): { from: number; to: number } | null {
  const body = source.text.slice(cls.bodyStart, cls.bodyEnd);
  const re = new RegExp(String.raw`\b(?:const|static\s+readonly|readonly\s+static)\s+(?:string|String)\s+${name}\s*=(?!=)`);
  const m = body.match(re);
  if (!m) return null;
  const from = cls.bodyStart + m.index! + m[0].length;
  const to = source.text.indexOf(";", from);
  return to < 0 ? null : { from, to };
}

/** C# keywords and contextual words that never name a referenced type. */
export const NOT_TYPES: ReadonlySet<string> = new Set(("abstract as base bool break byte case catch char checked class const continue decimal default " +
  "delegate do double else enum event explicit extern false finally fixed float for foreach goto if implicit in int " +
  "interface internal is lock long namespace new null object operator out override params private protected public " +
  "readonly ref return sbyte sealed short sizeof stackalloc static string struct switch this throw true try typeof uint " +
  "ulong unchecked unsafe ushort using virtual void volatile while var dynamic async await yield record partial get set " +
  "init add remove when where nameof not and or with global nint nuint let from select orderby group into join on " +
  "equals by ascending descending required scoped").split(" "));
/** Words that follow an expression, so `x is` / `x in` is never a declaration or a cast. */
export const AFTER_EXPRESSION: ReadonlySet<string> = new Set(["is", "as", "in", "and", "or", "not", "when", "with", "switch", "where", "select",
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
export function readType(text: string, start: number): { type: string; end: number } | null {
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
 * Cast `(T)operand` whose `(` is at `open`: `T` as written (nullable/array suffix kept), its start,
 * and the offset of the operand. A parenthesised expression (`(x) is`, `F(x)`, `(x) + 1`) is not a
 * cast: the `(` must not follow a value (unless after `return`/`await`...) and the `)` must be
 * followed by an identifier or `(`.
 */
export function castAt(text: string, open: number): { type: string; start: number; operand: number } | null {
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
 * Type of a whole expression that is a single cast of a primary operand: `(T)x`, `(T)x.F()` or
 * `x as T` give `T`; anything else (`(T)x + y`, `a ?? b as T`, no cast) gives null.
 */
export function castExpressionType(expression: string): string | null {
  const open = expression.search(/\S/);
  if (expression[open] === "(") {
    const cast = castAt(expression, open);
    return cast && SIMPLE_OPERAND.test(expression.slice(cast.operand)) ? cast.type : null;
  }
  return expression.match(AS_CAST)?.[2].replace(/\s+/g, "") ?? null;
}

const CREATED_TYPE = /\bnew\s+((?:global::)?[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*(?:\s*<[^;{}()=]+>)?)\s*$/;

/**
 * Explicitly typed object creation ending at `end` (`new T(...)`, `new T { }`,
 * `new T(...) { }`, `new T<U>()`, any of them in parentheses). Implicit `new(...)`
 * and any other expression yield null.
 */
export function createdTypeBefore(text: string, end: number, depth = 0): { type: string; start: number } | null {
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
