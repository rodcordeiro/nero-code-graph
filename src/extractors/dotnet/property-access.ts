import {
  SAMPLE_LIMIT,
  type GraphEdge,
  type SampledCount,
  type UnresolvedPropertyAccessReason,
} from "../../contracts/types.js";
import { castExpressionType, createdTypeBefore, lastNonSpace, lineAt, matchingBack, NOT_TYPES, AFTER_EXPRESSION, castAt } from "./csharp-text.js";

/** Minimal view of a C# source the access scan needs (masked text). */
export type AccessSource = { path: string; text: string };

/** Result of looking a member name up a local type and its local bases (nearest declaration wins). */
export type MemberLookup<P> = {
  /** Local property found. */
  property?: P;
  /** Declared type of a field found (followed in chains, never an edge). */
  field?: string;
  /** A method (or other non-property member) has the name. */
  member?: boolean;
  /** The chain reached a non-local base before finding the name. */
  external?: boolean;
};

/**
 * Hooks into the extractor's verified type and property index (kept outside so this module stays
 * pure). `O` is a local type declaration in its source, `P` a local property.
 */
export type PropertyAccessIndex<S extends AccessSource, O extends { source: S }, P> = {
  /** Local types that `type` names from `source`; `blocked` when the lookup must stay conservative. */
  resolve(source: S, type: string): { hits: O[]; blocked?: unknown };
  /** Local base of `owner`: `null` when it has none, `undefined` when the base is not local. */
  baseOf(owner: O): O | null | undefined;
  /** Member `name` on `owner` or up its local bases. */
  member(owner: O, name: string): MemberLookup<P>;
  /** Every local property named `name`. */
  named(name: string): readonly P[];
  /** Declared type of a property and the source it is written in. */
  declared(property: P): { type: string; source: S };
  /** Node id of a property. */
  id(property: P): string;
};

/** Per-reason tally of unresolved property accesses: access count plus accessing method ids. */
export type PropertyAccessTally = Record<UnresolvedPropertyAccessReason, { count: number; methods: Set<string> }>;

/** Empty tally for {@link emitPropertyAccesses}. */
export function newPropertyAccessTally(): PropertyAccessTally {
  return { untypedReceiver: { count: 0, methods: new Set() }, externalType: { count: 0, methods: new Set() },
    noLocalCandidate: { count: 0, methods: new Set() } };
}

/** `stats.unresolvedPropertyAccesses` from a tally (sorted sample of up to `SAMPLE_LIMIT` method ids). */
export function propertyAccessStats(tally: PropertyAccessTally): Record<UnresolvedPropertyAccessReason, SampledCount> {
  return Object.fromEntries(Object.entries(tally).map(([reason, { count, methods }]) =>
    [reason, { count, sampleIds: [...methods].sort().slice(0, SAMPLE_LIMIT) }])) as Record<UnresolvedPropertyAccessReason, SampledCount>;
}

/** How the last segment of an access chain is used. */
type AccessMode = "read" | "write" | "readwrite";

/** Receiver state while walking an access chain. */
type ReceiverState<O> = { kind: "local"; owner: O } | { kind: "untyped" } | { kind: "external" };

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

/** Input of {@link emitPropertyAccesses} for one method body. */
export type PropertyAccessContext<S extends AccessSource, O extends { source: S }, P> = {
  source: S;
  /** Declaring type of the method (receiver of `this` and implicit accesses). */
  self: O;
  /** Offsets of the method body: its opening and closing delimiter (inclusive). */
  bodyStart: number;
  bodyEnd: number;
  /** Node id of the method (edge origin and tally sample). */
  from: string;
  index: PropertyAccessIndex<S, O, P>;
  /** Declared or inferred type of a local/parameter/field in scope (`null` if untyped). */
  bindingType: (name: string, offset: number) => string | null;
  /** Whether a local or parameter (not a member) named `name` is in scope. */
  localBound: (name: string, offset: number) => boolean;
  addEdge: (edge: GraphEdge) => void;
  tally: PropertyAccessTally;
};

/**
 * `reads`/`writes` method → property for one method body (spec 004, stories 1, 2, 5–9). Each access
 * chain (`a.B.C`, `this.B`, implicit `B`, `new T().B`, `((T)x).B`, `(x as T).B`) is walked segment by
 * segment while the receiver type is local and known: `EXTRACTED` for the property found on that type
 * or up its local base chain; `AMBIGUOUS` when the receiver has no type and exactly one local property
 * has the name; nothing for an external receiver type (counted as `externalType`). The left side of
 * `=` and an initializer member (`new T { P = x }`) are writes; compound assignment (`+=`, `??=`...)
 * is a read and a write; the rest is a read (slice 3). Accesses inside lambdas belong to the enclosing
 * method; an untyped lambda parameter takes the element type of a typed local receiver
 * (`xs.Select(p => p.B)` with `List<T> xs`). The type of a cast `(T)x` is never a value access. One
 * edge per access line and kind.
 *
 * Pure apart from `addEdge` and `tally`: same input, same calls; no I/O.
 */
export function emitPropertyAccesses<S extends AccessSource, O extends { source: S }, P>(
  context: PropertyAccessContext<S, O, P>): void {
  const { source, self, index, from, addEdge, tally } = context;
  const text = source.text;
  const start = context.bodyStart;
  const end = context.bodyEnd + 1;
  const body = text.slice(start, end);
  const count = (reason: UnresolvedPropertyAccessReason) => {
    tally[reason].count++;
    tally[reason].methods.add(from);
  };
  /** Receiver state of `type` as written in source `written` (not always the method's own source). */
  const stateOf = (type: string | null, written: S): ReceiverState<O> => {
    const bare = type?.replace(/\?$/, "") ?? null;
    if (!bare || bare === "dynamic" || bare === "object" || bare === "var") return { kind: "untyped" };
    const { hits, blocked } = index.resolve(written, bare);
    if (blocked || hits.length > 1) return { kind: "untyped" };
    return hits.length === 1 ? { kind: "local", owner: hits[0] } : { kind: "external" };
  };
  const emit = (target: P, offset: number, write: boolean, certain: boolean) => {
    addEdge({ from, to: index.id(target), kind: write ? "writes" : "reads", provenance: certain ? "EXTRACTED" : "AMBIGUOUS",
      evidence: { file: source.path, line: lineAt(text, offset) } });
  };
  /** Walk `segments` (name + absolute offset) from `state`; `mode` applies to the last one, the rest are reads. */
  const walk = (state: ReceiverState<O>, segments: { name: string; offset: number }[], mode: AccessMode) => {
    for (const [i, { name, offset }] of segments.entries()) {
      const last = i === segments.length - 1 ? mode : "read";
      const emitAll = (target: P, certain: boolean) => {
        if (last !== "write") emit(target, offset, false, certain);
        if (last !== "read") emit(target, offset, true, certain);
      };
      if (state.kind === "untyped") {
        const candidates = index.named(name);
        if (candidates.length === 1) emitAll(candidates[0], false);
        else if (candidates.length > 1) count("untypedReceiver");
        return;
      }
      if (state.kind === "external") {
        if (index.named(name).length) count("externalType");
        return;
      }
      const found = index.member(state.owner, name);
      if (found.property) {
        emitAll(found.property, true);
        const declared = index.declared(found.property);
        state = stateOf(declared.type, declared.source);
      } else if (found.field) {
        state = stateOf(found.field, state.owner.source);
      } else if (found.external) {
        if (index.named(name).length) count("externalType");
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
      const state: ReceiverState<O> | null = head === "this" ? { kind: "local", owner: self } : (() => {
        const base = index.baseOf(self);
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
    const own = index.member(self, head);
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
  // Chains on an expression result: `new T(...).B` and casts resolve; other results are untyped receivers.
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
