import { makeNodeId } from "../../contracts/node-id.js";
import type { GraphEdge, GraphNode } from "../../contracts/types.js";
import { argumentSpans, constantField, lineAt, literalValue, matching } from "./dapper-sql.js";

/** Minimal view of a C# type declaration the EF Core scan needs (offsets into the masked text). */
export type EfClass = { name: string; start: number; bodyStart: number; bodyEnd: number; bases: string[] };

/** Minimal view of a C# source the EF Core scan needs (masked/raw aligned char by char). */
export type EfSource<C extends EfClass = EfClass> = {
  path: string;
  /** Source with literals and comments blanked (`maskLiterals`). */
  text: string;
  raw: string;
  classes: C[];
};

/** A local type declaration in its source. */
export type EfType<S, C> = { source: S; cls: C };

/** Hooks into the extractor's verified type index (kept outside so this module stays pure). */
export type EfCoreResolver<S, C> = {
  /** Unique local type `reference` names from the context of `cls`, or undefined. */
  lookup(source: S, cls: C, reference: string): EfType<S, C> | undefined;
  /** Node id of a local type. */
  classId(source: S, cls: C): string;
  /** Property node id of `name` declared on `entity` or its local bases, or undefined (absent or external base). */
  property(entity: EfType<S, C>, name: string): string | undefined;
};

/** Data nodes and `maps_to`/`contains` edges declared by EF Core entity configurations. */
export type EfCoreResult = { nodes: GraphNode[]; edges: GraphEdge[] };

const ENTITY_CONFIGURATION = /^(?:global::)?(?:[A-Za-z_]\w*\.)*IEntityTypeConfiguration<(.+)>$/;

/**
 * Turn EF Core entity configurations into `maps_to` edges (spec 004, slice 4). A configuration is a
 * type whose base list reaches `IEntityTypeConfiguration<T>`, directly or through local generic bases
 * that wrap it (`BaseMap<T>`); the entity is the generic argument resolved to a unique local type.
 * In its body, `ToTable("TABELA"[, "OWNER"])` yields `maps_to` entity → `table`, and
 * `Property(p => p.X).HasColumnName("COL")` yields `maps_to` property → `column` plus `contains`
 * table → column; a literal `HasColumnType` becomes the column's `columnType`. Names come from a
 * literal or a `const`/`static readonly` string field resolved to a literal; anything else, an
 * unresolved entity or property, or a property without `HasColumnName` yields no edge. Every edge
 * emitted is `EXTRACTED` (only proven, unique targets reach this point).
 *
 * Pure function: same input, same output; no I/O.
 *
 * @param sources C# sources with their type declarations.
 * @param resolver lookups into the extractor's type and property index.
 * @returns table/column nodes and the `maps_to`/`contains` edges, deduplicated.
 */
export function extractEfCoreMappings<C extends EfClass, S extends EfSource<C>>(
  sources: S[], resolver: EfCoreResolver<S, C>): EfCoreResult {
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();
  const addEdge = (edge: GraphEdge) => edges.set(JSON.stringify(edge), edge);
  for (const source of sources) {
    for (const cls of source.classes) {
      const reference = entityReference(source, cls, resolver, new Set());
      const entity = reference && resolver.lookup(reference.source, reference.cls, reference.reference);
      if (!entity) continue;
      const strings = (from: number, to: number) => stringValue(source, cls, from, to, sources);
      let table: string | undefined;
      for (const call of calls(source, cls, "ToTable")) {
        const nameSpan = argument(source, call.args, "name", 0);
        const name = nameSpan && strings(...nameSpan);
        if (!name) continue;
        const ownerSpan = argument(source, call.args, "schema", 1);
        const owner = ownerSpan && strings(...ownerSpan);
        const evidence = { file: source.path, line: lineAt(source.text, call.at) };
        const id = makeNodeId({ kind: "table", symbol: name });
        const node: GraphNode = nodes.get(id) ?? { id, kind: "table", name: name.toUpperCase(), location: evidence };
        if (owner && !node.owner) node.owner = owner;
        nodes.set(id, node);
        addEdge({ from: resolver.classId(entity.source, entity.cls), to: id, kind: "maps_to", provenance: "EXTRACTED", evidence });
        table ??= name;
      }
      if (!table) continue;
      for (const call of calls(source, cls, "Property")) {
        const lambda = call.args.length === 1 &&
          source.text.slice(...call.args[0]).match(/^\s*\(?\s*([A-Za-z_]\w*)\s*\)?\s*=>\s*\1\s*\.\s*([A-Za-z_]\w*)\s*$/);
        if (!lambda) continue;
        const chain = chainedCalls(source, call.close);
        const columnCall = chain.find(link => link.name === "HasColumnName");
        const column = columnCall?.args[0] && strings(...columnCall.args[0]);
        const property = column && resolver.property(entity, lambda[2]);
        if (!column || !property) continue;
        const typeCall = chain.find(link => link.name === "HasColumnType");
        const columnType = typeCall?.args[0] && strings(...typeCall.args[0]);
        const evidence = { file: source.path, line: lineAt(source.text, call.at) };
        const tableId = makeNodeId({ kind: "table", symbol: table });
        const id = makeNodeId({ kind: "column", symbol: `${table}.${column}` });
        const node: GraphNode = nodes.get(id) ?? { id, kind: "column", name: column.toUpperCase(), location: evidence };
        if (columnType && !node.columnType) node.columnType = columnType;
        nodes.set(id, node);
        addEdge({ from: tableId, to: id, kind: "contains", provenance: "EXTRACTED", evidence });
        addEdge({ from: property, to: id, kind: "maps_to", provenance: "EXTRACTED", evidence });
      }
    }
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

/**
 * Entity reference of a configuration type, with the declaration whose context resolves it: the
 * argument of a direct `IEntityTypeConfiguration<T>` base, or the argument a local generic base
 * substitutes for its own type parameter (any depth).
 */
function entityReference<S extends EfSource<C>, C extends EfClass>(source: S, cls: C, resolver: EfCoreResolver<S, C>,
  seen: Set<C>): { source: S; cls: C; reference: string } | undefined {
  if (seen.has(cls)) return undefined;
  seen.add(cls);
  for (const reference of cls.bases) {
    const direct = reference.match(ENTITY_CONFIGURATION);
    if (direct) return { source, cls, reference: direct[1] };
    const base = resolver.lookup(source, cls, reference);
    if (!base || base.cls === cls) continue;
    const inner = entityReference(base.source, base.cls, resolver, seen);
    if (!inner) continue;
    const index = inner.cls === base.cls ? typeParameters(base.source, base.cls).indexOf(inner.reference) : -1;
    if (index < 0) return inner;
    const argument = genericArguments(reference)[index];
    if (argument) return { source, cls, reference: argument };
  }
  return undefined;
}

/** Type parameter names of a generic declaration (variance modifiers dropped). */
function typeParameters(source: EfSource, cls: EfClass): string[] {
  const header = source.text.slice(cls.start, cls.bodyStart);
  const at = header.search(new RegExp(String.raw`\b${cls.name}\s*<`));
  if (at < 0) return [];
  const open = header.indexOf("<", at);
  const close = matching(header, open, "<", ">");
  return close < 0 ? [] : splitTopLevel(header.slice(open + 1, close)).map(p => p.replace(/^(?:in|out)\s+/, ""));
}

/** Top-level generic arguments of a whitespace-free reference (`Map<A,B<C>>` → `A`, `B<C>`). */
function genericArguments(reference: string): string[] {
  const generic = reference.match(/^[^<]+<(.*)>$/);
  return generic ? splitTopLevel(generic[1]) : [];
}

function splitTopLevel(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let k = 0; k < list.length; k++) {
    if (list[k] === "<") depth++;
    else if (list[k] === ">") depth--;
    else if (list[k] === "," && depth === 0) {
      parts.push(list.slice(start, k).trim());
      start = k + 1;
    }
  }
  parts.push(list.slice(start).trim());
  return parts.filter(Boolean);
}

type Call = { at: number; close: number; args: Array<[number, number]> };

/** Invocations of `.name(...)` (member calls only) inside the body of `cls`. */
function calls(source: EfSource, cls: EfClass, name: string): Call[] {
  const out: Call[] = [];
  const body = source.text.slice(cls.bodyStart, cls.bodyEnd);
  for (const m of body.matchAll(new RegExp(String.raw`\.\s*${name}\s*\(`, "g"))) {
    const at = cls.bodyStart + m.index;
    const open = at + m[0].length - 1;
    const close = matching(source.text, open);
    if (close < 0) continue;
    out.push({ at, close, args: nonEmpty(source, argumentSpans(source.text, open, close)) });
  }
  return out;
}

/** Argument named `label`, else the positional one at `index` (positional arguments precede named ones). */
function argument(source: EfSource, spans: Array<[number, number]>, label: string, index: number): [number, number] | undefined {
  const named = /^\s*([A-Za-z_]\w*)\s*:(?!:)/;
  return spans.find(([a, b]) => source.text.slice(a, b).match(named)?.[1] === label) ??
    spans.filter(([a, b]) => !named.test(source.text.slice(a, b)))[index];
}

/** Member calls chained right after `close` (`.A(..).B(..)`), until the chain ends. */
function chainedCalls(source: EfSource, close: number): Array<{ name: string; args: Array<[number, number]> }> {
  const text = source.text;
  const out: Array<{ name: string; args: Array<[number, number]> }> = [];
  const link = /\s*\.\s*([A-Za-z_]\w*)\s*(?:<[^;{}()]*>)?\s*\(/y;
  for (let at = close + 1; ;) {
    link.lastIndex = at;
    const m = link.exec(text);
    if (!m) return out;
    const open = at + m[0].length - 1;
    const end = matching(text, open);
    if (end < 0) return out;
    out.push({ name: m[1], args: nonEmpty(source, argumentSpans(text, open, end)) });
    at = end + 1;
  }
}

/** Spans that are not blank in the raw text (masked literals are blank in `text`). */
function nonEmpty(source: EfSource, spans: Array<[number, number]>): Array<[number, number]> {
  return spans.filter(([a, b]) => source.raw.slice(a, b).trim() !== "");
}

/**
 * String value of an argument span: a non-interpolated literal, or a `const`/`static readonly`
 * string field (of `cls` or of a uniquely named local type, `Tipo.CAMPO`) resolved to a literal.
 */
function stringValue(source: EfSource, cls: EfClass, from: number, to: number, sources: EfSource[], depth = 0): string | undefined {
  const raw = source.raw.slice(from, to).replace(/^\s*[A-Za-z_]\w*\s*:(?!:)/, "");
  const literal = literalValue(raw);
  if (literal !== null) return literal;
  if (depth > 5) return undefined;
  const ref = raw.trim().match(/^(?:([A-Za-z_]\w*)\s*\.\s*)?([A-Za-z_]\w*)$/);
  if (!ref) return undefined;
  const [, qualifier, name] = ref;
  const owners = qualifier
    ? sources.flatMap(s => s.classes.filter(c => c.name === qualifier).map(c => ({ s, c })))
    : [{ s: source, c: cls }];
  if (owners.length !== 1) return undefined;
  const field = constantField(owners[0].s, owners[0].c, name);
  return field ? stringValue(owners[0].s, owners[0].c, field.from, field.to, sources, depth + 1) : undefined;
}
