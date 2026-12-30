/** `#region`/`#endregion` directive with its title. In C# code, `#` only ever starts a directive. */
const REGION = /#[ \t]*(?:region|endregion)\b[^\r\n]*/y;

/**
 * Strip string/verbatim/raw literals and comments so the regex structure scan
 * does not treat quoted class/method names as declarations. The code inside
 * the holes `{...}` of interpolated strings (regular, verbatim, raw with one or
 * more `$`) is kept, so its calls are read like any other code; only literal
 * text, escaped braces, alignment and format are blanked. `#region`/`#endregion`
 * lines are blanked too: a title is free text and would read as code. Other
 * directives are kept (callers look for `#if`). Output has the same
 * length and line breaks as the input. Does not store literals.
 *
 * Pure function: same input, same output; no I/O.
 *
 * @param text C# source text.
 * @returns The masked text, aligned character by character with `text`.
 */
export function maskLiterals(text: string): string {
  const buf = text.split("");
  const n = text.length;
  const blank = (from: number, to: number) => {
    for (let k = from; k < to && k < n; k++) if (buf[k] !== "\n") buf[k] = " ";
  };
  const run = (at: number, ch: string) => {
    let k = at;
    while (k < n && text[k] === ch) k++;
    return k - at;
  };

  /**
   * Scan code from `i`. In hole mode stop (without consuming) at a depth-0
   * `}`, or at a depth-0 `,`/`:` that starts alignment/format.
   */
  const code = (start: number, hole: boolean): number => {
    let i = start;
    let depth = 0;
    while (i < n) {
      const ch = text[i];
      if (ch === "/" && text[i + 1] === "/") {
        const from = i;
        while (i < n && text[i] !== "\n") i++;
        blank(from, i);
        continue;
      }
      if (ch === "/" && text[i + 1] === "*") {
        const end = text.indexOf("*/", i + 2);
        const to = end < 0 ? n : end + 2;
        blank(i, to);
        i = to;
        continue;
      }
      if (ch === "#") {
        REGION.lastIndex = i;
        const directive = REGION.exec(text);
        if (directive) {
          blank(i, i + directive[0].length);
          i += directive[0].length;
          continue;
        }
      }
      const literal = stringAt(i);
      if (literal !== i) {
        i = literal;
        continue;
      }
      if (hole) {
        if (ch === "(" || ch === "[" || ch === "{") depth++;
        else if (ch === ")" || ch === "]") depth--;
        else if (ch === "}") {
          if (depth === 0) return i;
          depth--;
        } else if (depth === 0 && (ch === "," || (ch === ":" && text[i + 1] !== ":" && text[i - 1] !== ":"))) return i;
      }
      i++;
    }
    return i;
  };

  /** Blank alignment/format of a hole up to its closing `}`; returns that index. */
  const holeTail = (at: number): number => {
    let i = at;
    while (i < n && text[i] !== "}" && text[i] !== "\n") i++;
    blank(at, i);
    return i;
  };

  /** If a literal starts at `i`, mask it and return the index after it; else `i`. */
  const stringAt = (i: number): number => {
    const ch = text[i];
    let dollars = 0;
    let k = i;
    let verbatim = false;
    if (ch === "@" && text[i + 1] === "$") {
      verbatim = true;
      k++;
    }
    dollars = run(k, "$");
    k += dollars;
    if (!verbatim && dollars > 0 && text[k] === "@") {
      verbatim = true;
      k++;
    }
    if (ch === "@" && !verbatim && text[i + 1] === '"') {
      verbatim = true;
      k++;
    }
    if (text[k] === "'" && k === i) return charLiteral(i);
    if (text[k] !== '"') return i;
    const quotes = run(k, '"');
    if (!verbatim && quotes >= 3) return raw(i, k, quotes, dollars);
    blank(i, k + 1);
    return dollars > 0 ? interpolated(k + 1, verbatim) : plain(k + 1, verbatim);
  };

  const charLiteral = (i: number): number => {
    let k = i + 1;
    while (k < n && text[k] !== "'" && text[k] !== "\n") k += text[k] === "\\" ? 2 : 1;
    blank(i, k + 1);
    return Math.min(k + 1, n);
  };

  /** Regular or verbatim string body after the opening quote. */
  const plain = (start: number, verbatim: boolean): number => {
    let k = start;
    while (k < n) {
      if (!verbatim && text[k] === "\\") k += 2;
      else if (verbatim && text[k] === '"' && text[k + 1] === '"') k += 2;
      else if (text[k] === '"') { k++; break; }
      else if (!verbatim && text[k] === "\n") break;
      else k++;
    }
    blank(start, k);
    return Math.min(k, n);
  };

  /** Interpolated regular/verbatim body: keep hole code, blank the rest. */
  const interpolated = (start: number, verbatim: boolean): number => {
    let k = start;
    while (k < n) {
      const c = text[k];
      if (!verbatim && c === "\\") { blank(k, k + 2); k += 2; continue; }
      if (verbatim && c === '"' && text[k + 1] === '"') { blank(k, k + 2); k += 2; continue; }
      if (c === '"') { blank(k, k + 1); return k + 1; }
      if ((c === "{" && text[k + 1] === "{") || (c === "}" && text[k + 1] === "}")) { blank(k, k + 2); k += 2; continue; }
      if (c === "{") {
        blank(k, k + 1);
        k = holeTail(code(k + 1, true));
        if (text[k] === "}") { blank(k, k + 1); k++; }
        continue;
      }
      if (!verbatim && c === "\n") return k;
      blank(k, k + 1);
      k++;
    }
    return k;
  };

  /** Raw string (`"""`), interpolated when `dollars > 0`. */
  const raw = (start: number, open: number, quotes: number, dollars: number): number => {
    blank(start, open + quotes);
    let k = open + quotes;
    while (k < n) {
      if (text[k] === '"') {
        const q = run(k, '"');
        blank(k, k + q);
        k += q;
        if (q >= quotes) return k;
        continue;
      }
      if (dollars > 0 && text[k] === "{") {
        const b = run(k, "{");
        if (b < dollars) { blank(k, k + b); k += b; continue; }
        blank(k, k + b);
        k = holeTail(code(k + b, true));
        const close = Math.min(run(k, "}"), dollars);
        blank(k, k + close);
        k += close;
        continue;
      }
      blank(k, k + 1);
      k++;
    }
    return k;
  };

  code(0, false);
  return buf.join("");
}
