import { boundaryNameFromId, makeNodeId } from "../../contracts/node-id.js";
import {
  SAMPLE_LIMIT,
  type GraphEdge,
  type GraphNode,
  type SampledCount,
  type UnresolvedChannelReason,
} from "../../contracts/types.js";
import { argumentSpans, constantField, lineAt, literalValue, matching, splitTopLevel } from "./csharp-text.js";

/**
 * A publish or consume API recognized by method name (spec 005, "Extrator .NET"). The queue name is
 * the argument named `nameParameter` when the call names it, else the positional argument at
 * `nameArgument` (0-based).
 */
export type MessagingMethod = {
  name: string;
  relation: "publishes" | "consumes";
  nameArgument: number;
  nameParameter?: string;
};

/**
 * Publish/consume methods recognized by default: `IMessagePublisher.PublishAsync`/`PublishBatchAsync`
 * and `IMessageConsumer.ConsumeAsync`/`ConsumeBatchAsync` (GrupoSonda.Framework.Messaging, queue first),
 * and RabbitMQ.Client `BasicPublish`/`BasicConsume` (+ `Async`; routing key second on publish).
 * Extra methods come from the `messagingMethods` extractor option.
 */
export const DEFAULT_MESSAGING_METHODS: readonly MessagingMethod[] = [
  { name: "PublishAsync", relation: "publishes", nameArgument: 0, nameParameter: "queue" },
  { name: "PublishBatchAsync", relation: "publishes", nameArgument: 0, nameParameter: "queue" },
  { name: "ConsumeAsync", relation: "consumes", nameArgument: 0, nameParameter: "queue" },
  { name: "ConsumeBatchAsync", relation: "consumes", nameArgument: 0, nameParameter: "queue" },
  { name: "BasicPublish", relation: "publishes", nameArgument: 1, nameParameter: "routingKey" },
  { name: "BasicPublishAsync", relation: "publishes", nameArgument: 1, nameParameter: "routingKey" },
  { name: "BasicConsume", relation: "consumes", nameArgument: 0, nameParameter: "queue" },
  { name: "BasicConsumeAsync", relation: "consumes", nameArgument: 0, nameParameter: "queue" },
];

type Span = { from: number; to: number };
type ClassView = { name: string; bodyStart: number; bodyEnd: number };
type MethodView = { id: string; owner: ClassView; parameters: string; bodyStart: number; bodyEnd: number };

/** Minimal view of a C# source the messaging scan needs (masked/raw aligned char by char). */
export type MessagingSource = {
  path: string;
  /** Source with literals and comments blanked (`maskLiterals`). */
  text: string;
  raw: string;
  classes: ClassView[];
  methods: MethodView[];
};

/** `channel` nodes, `publishes`/`consumes` edges and `unresolvedChannels` counts. */
export type MessagingResult = {
  nodes: GraphNode[];
  edges: GraphEdge[];
  unresolvedChannels: Record<UnresolvedChannelReason, SampledCount>;
};

type Resolved = { value: string } | { reason: UnresolvedChannelReason };
type Context = { source: MessagingSource; method: MethodView; sources: MessagingSource[] };

/**
 * Textual fallback for run-time configuration reads (`GetValue`, `GetSection`, env vars, members of
 * identifiers named like configuration/options/settings): used only when the receiver's type is unknown.
 */
const CONFIGURATION = /\b\w*(?:configuration|config|settings|options)\w*\s*(?:\??\[|\??\.)|\b(?:GetValue|GetSection|GetValueAppSetting|GetConnectionString|GetEnvironmentVariable)\b/i;
/** Destination (vhost) factory of GrupoSonda.Framework.Messaging. */
const DESTINATION_FACTORY = /\bForVHost\s*\(/g;
const NAMED_ARGUMENT = /^\s*([A-Za-z_]\w*)\s*:(?!:)/;

/**
 * Find calls to publish/consume methods in method bodies and turn the queue name into a `channel`
 * node plus a `publishes`/`consumes` edge from the calling method, always `INFERRED`, with evidence on
 * the call line (ADR-0007). The name resolves from a literal, a local variable or `const`, or a
 * `const`/`static readonly` field of the own or another local class (qualified by the class, or by
 * namespace and class); the destination (vhost) the same
 * way, from a `ForVHost(...)` factory in the call arguments or in a local/field they name. A name that
 * does not resolve yields no node and is counted by reason (`configuration`, `parameter`, `expression`):
 * the reason comes from the declared or assigned type of the receiver/field (`IConfiguration`, `IOptions<T>`
 * and `o.Value`, a constructor parameter), and from the identifier name only when no type is known.
 *
 * Pure function: same input, same output; no I/O.
 *
 * @param sources C# sources with their classes and methods (method ids already built).
 * @param extraMethods methods recognized besides {@link DEFAULT_MESSAGING_METHODS}.
 * @returns nodes, edges and the `unresolvedChannels` block (every reason present, up to `SAMPLE_LIMIT` method ids).
 */
export function extractMessaging(sources: MessagingSource[], extraMethods: readonly MessagingMethod[] = []): MessagingResult {
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();
  const unresolved: Record<UnresolvedChannelReason, { count: number; ids: Set<string> }> = {
    configuration: { count: 0, ids: new Set() }, parameter: { count: 0, ids: new Set() }, expression: { count: 0, ids: new Set() },
  };
  const byName = new Map<string, MessagingMethod>();
  for (const method of [...DEFAULT_MESSAGING_METHODS, ...extraMethods]) byName.set(method.name, method);
  const callRe = /\.\s*([A-Za-z_]\w*)\s*(?:<[^;{}()]*>)?\s*\(/g;
  for (const source of sources) {
    for (const method of source.methods) {
      const ctx: Context = { source, method, sources };
      const body = source.text.slice(method.bodyStart, method.bodyEnd);
      for (const m of body.matchAll(callRe)) {
        const api = byName.get(m[1]);
        if (!api) continue;
        const at = method.bodyStart + m.index;
        const open = at + m[0].length - 1;
        const close = matching(source.text, open, "(", ")");
        if (close < 0) continue;
        const spans = argumentSpans(source.text, source.raw, open, close);
        const nameSpan = nameArgument(source.text, spans, api);
        if (!nameSpan) continue;
        const name = resolve(ctx, nameSpan, 0);
        if ("reason" in name) {
          unresolved[name.reason].count++;
          unresolved[name.reason].ids.add(method.id);
          continue;
        }
        const destination = destinationOf(ctx, spans.filter(([a]) => a !== nameSpan.label));
        const id = makeNodeId({ kind: "channel", symbol: destination ? `${destination}/${name.value}` : name.value });
        const boundaryName = boundaryNameFromId(id);
        const evidence = { file: source.path, line: lineAt(source.text, at) };
        if (!nodes.has(id)) nodes.set(id, { id, kind: "channel", name: boundaryName, location: evidence, boundaryName });
        const edge: GraphEdge = { from: method.id, to: id, kind: api.relation, provenance: "INFERRED", evidence };
        edges.set(JSON.stringify(edge), edge);
      }
    }
  }
  const sampled = ({ count, ids }: { count: number; ids: Set<string> }): SampledCount =>
    ({ count, sampleIds: [...ids].sort().slice(0, SAMPLE_LIMIT) });
  return { nodes: [...nodes.values()], edges: [...edges.values()],
    unresolvedChannels: { configuration: sampled(unresolved.configuration), parameter: sampled(unresolved.parameter),
      expression: sampled(unresolved.expression) } };
}

/** Span of the queue-name argument (label stripped); `label` keeps the original start to exclude it later. */
function nameArgument(text: string, spans: Array<[number, number]>, api: MessagingMethod): (Span & { label: number }) | null {
  const named = api.nameParameter
    ? spans.find(([a, b]) => text.slice(a, b).match(NAMED_ARGUMENT)?.[1] === api.nameParameter) : undefined;
  const pick = named ?? spans.filter(([a, b]) => !NAMED_ARGUMENT.test(text.slice(a, b)))[api.nameArgument];
  if (!pick) return null;
  const label = text.slice(pick[0], pick[1]).match(NAMED_ARGUMENT);
  return { from: pick[0] + (label ? label[0].length : 0), to: pick[1], label: pick[0] };
}

/** Literal value of the expression `span`, following locals and constants; else the reason it does not resolve. */
function resolve(ctx: Context, span: Span, depth: number): Resolved {
  const { source, method, sources } = ctx;
  const raw = source.raw.slice(span.from, span.to).trim();
  const masked = source.text.slice(span.from, span.to).trim();
  const literal = literalValue(raw);
  if (literal !== null) return literal.trim() ? { value: literal.trim() } : { reason: "expression" };
  // Constants first: a local class named `FilaSettings` is still a constant holder.
  const fallback: Resolved = { reason: receiverReason(ctx, masked) ?? (CONFIGURATION.test(masked) ? "configuration" : "expression") };
  const ref = masked.match(/^(?:this\s*\.\s*)?(?:((?:[A-Za-z_]\w*\s*\.\s*)*[A-Za-z_]\w*)\s*\.\s*)?([A-Za-z_]\w*)$/);
  if (!ref || depth > 5) return fallback;
  const [, qualifier, name] = ref;
  if (!qualifier) {
    if (!/^this\b/.test(masked)) {
      const local = localDefinition(source, method, name, span.from);
      if (local) return local.reassigned ? { reason: "expression" } : resolve(ctx, local, depth + 1);
      if (isParameter(method, name)) return { reason: "parameter" };
    }
    const field = constantField(source, method.owner, name);
    if (field) return resolve(ctx, field, depth + 1);
    return { reason: fieldReason(source, method.owner, name, false) ?? fallback.reason };
  }
  // `Filas.Q` and `App.Shared.Filas.Q` name the same constant holder: the class is the last qualifier segment.
  const holder = qualifier.slice(qualifier.lastIndexOf(".") + 1).trim();
  for (const s of sources) {
    for (const cls of s.classes.filter(c => c.name === holder)) {
      const field = constantField(s, cls, name);
      if (field) return resolve({ ...ctx, source: s }, field, depth + 1);
    }
  }
  return fallback;
}

/** Run-time configuration types: `IConfiguration*` and `IOptions<T>`/`IOptionsMonitor<T>`/`IOptionsSnapshot<T>`. */
const CONFIGURATION_TYPE = /^(?:global::)?(?:[A-Za-z_]\w*\s*\.\s*)*(?:IConfiguration\w*|IOptions(?:Monitor|Snapshot)?\s*<)/;

/**
 * Reason of an expression read from a member or indexer of an identifier (`x.Fila`, `x["Fila"]`),
 * by the declared or assigned type of `x` (parameter or field), not by its name; `null` when the
 * type is unknown (the caller falls back to the textual heuristic).
 */
function receiverReason(ctx: Context, masked: string): UnresolvedChannelReason | null {
  const ident = masked.match(/^(?:this\s*\.\s*)?([A-Za-z_]\w*)\s*\??\s*[.[]/)?.[1];
  if (!ident) return null;
  const paramType = parameterType(ctx.method.parameters, ident);
  if (paramType !== null) return CONFIGURATION_TYPE.test(paramType) ? "configuration" : null;
  return fieldReason(ctx.source, ctx.method.owner, ident, true);
}

/**
 * Reason of a non-constant field `name` of `cls`, used as the queue name (`receiver: false`) or as
 * the receiver of a member/indexer read (`receiver: true`): `configuration` when declared with a
 * configuration type or assigned from one (`o.Value` of an `IOptions<T>` constructor parameter, a
 * configuration-typed parameter, a configuration read); `parameter` when assigned straight from a
 * constructor parameter (name only); `expression` when the type is known but none of these;
 * `null` when nothing is known about the field.
 */
function fieldReason(source: MessagingSource, cls: ClassView, name: string, receiver: boolean): UnresolvedChannelReason | null {
  const declared = fieldType(source, cls, name);
  if (declared && CONFIGURATION_TYPE.test(declared)) return "configuration";
  const assigned = fieldAssignment(source, cls, name);
  if (assigned) {
    const rhs = source.text.slice(assigned.from, assigned.to).trim();
    const params = constructorParameters(source, cls);
    const fromParam = rhs.match(/^([A-Za-z_]\w*)\s*(?:\??\s*([.[])\s*(\w*))?/);
    const paramType = fromParam ? parameterType(params, fromParam[1]) : null;
    if (fromParam && paramType !== null) {
      if (CONFIGURATION_TYPE.test(paramType)) return "configuration";
      if (!receiver && fromParam[0].length === rhs.length && !fromParam[2]) return "parameter";
    }
    if (CONFIGURATION.test(rhs)) return "configuration";
  }
  return declared || assigned ? "expression" : null;
}

/** Declared type of field `name` in the body of `cls` (modifiers dropped), or `null`. */
function fieldType(source: MessagingSource, cls: ClassView, name: string): string | null {
  const body = source.text.slice(cls.bodyStart, cls.bodyEnd);
  const re = new RegExp(String.raw`(?:^|[;{}\]])\s*(?:(?:public|private|protected|internal|static|readonly|volatile|required)\s+)*((?:global::)?[A-Za-z_][\w.]*(?:\s*<[^;{}()=]*>)?\??)\s+${name}\s*[;=]`);
  const type = body.match(re)?.[1];
  return type && !/^(?:return|await|new|var|const)$/.test(type) ? type : null;
}

/** Parameters of every explicit constructor of `cls`, joined as one list. */
function constructorParameters(source: MessagingSource, cls: ClassView): string {
  const body = source.text.slice(cls.bodyStart, cls.bodyEnd);
  const lists: string[] = [];
  for (const m of body.matchAll(new RegExp(String.raw`(?<!\bnew\s+)(?<![\w.])${cls.name}\s*\(`, "g"))) {
    const open = cls.bodyStart + m.index + m[0].length - 1;
    const close = matching(source.text, open, "(", ")");
    if (close > open) lists.push(source.text.slice(open + 1, close));
  }
  return lists.join(",");
}

/** Declared type of parameter `name` in a parameter list (attributes and `this`/`ref`/`in`/`out`/`params` dropped), or `null`. */
function parameterType(parameters: string, name: string): string | null {
  const re = new RegExp(String.raw`^(.*?)\s*\b${name}\s*(?:=.*)?$`, "s");
  for (const parameter of splitTopLevel(parameters)) {
    const type = parameter.trim().match(re)?.[1]
      ?.replace(/^(?:\[[^\]]*\]\s*)*/, "").replace(/^(?:(?:this|ref|in|out|params|scoped)\s+)*/, "").trim();
    if (type) return type;
  }
  return null;
}

/**
 * Normalized destination (vhost) of a call: the argument of a `ForVHost(...)` in `spans`, or in the
 * initializer of a local or field one of them names. Leading/trailing `/` dropped; unresolved → none.
 */
function destinationOf(ctx: Context, spans: Array<[number, number]>): string | null {
  const { source, method } = ctx;
  const candidates: Span[] = [];
  for (const [from, to] of spans) {
    candidates.push({ from, to });
    const ident = source.text.slice(from, to).match(/^\s*(?:[A-Za-z_]\w*\s*:(?!:))?\s*(?:this\s*\.\s*)?([A-Za-z_]\w*)\s*$/)?.[1];
    if (!ident) continue;
    const local = localDefinition(source, method, ident, from, "\\w+");
    const field = local ? null : fieldAssignment(source, method.owner, ident);
    const init = local ?? field;
    if (init) candidates.push(init);
  }
  for (const { from, to } of candidates) {
    for (const m of source.text.slice(from, to).matchAll(DESTINATION_FACTORY)) {
      const open = from + m.index + m[0].length - 1;
      const close = matching(source.text, open, "(", ")");
      const first = close < 0 ? undefined : argumentSpans(source.text, source.raw, open, close)[0];
      if (!first) continue;
      const value = resolve(ctx, { from: first[0], to: first[1] }, 0);
      if ("value" in value) return value.value.replace(/^\/+|\/+$/g, "") || null;
    }
  }
  return null;
}

/** Whether `name` is a declared parameter of `method`. */
function isParameter(method: MethodView, name: string): boolean {
  const re = new RegExp(String.raw`\b${name}\s*(?:=.*)?$`, "s");
  return splitTopLevel(method.parameters).some(parameter => re.test(parameter));
}

/** Initializer of a local declared (typed `type`, default `var`/`string`/`const string`) before `use` in the method body. */
function localDefinition(source: MessagingSource, method: MethodView, name: string, use: number, type = "var|string|String"):
  (Span & { reassigned: boolean }) | null {
  const body = source.text.slice(method.bodyStart, use);
  const re = new RegExp(String.raw`\b(?:const\s+)?(?:${type})\s+${name}\s*=(?!=)`, "g");
  let last: RegExpMatchArray | null = null;
  for (const m of body.matchAll(re)) last = m;
  if (!last) return null;
  const from = method.bodyStart + last.index! + last[0].length;
  const to = source.text.indexOf(";", from);
  if (to < 0 || to > use) return null;
  const reassigned = new RegExp(String.raw`(?<![\w.])${name}\s*(?:\+=|=(?!=))`).test(source.text.slice(to, use));
  return { from, to, reassigned };
}

/** Right-hand side of the first assignment (or initializer) of field `name` in the body of `cls`. */
function fieldAssignment(source: MessagingSource, cls: ClassView, name: string): Span | null {
  const body = source.text.slice(cls.bodyStart, cls.bodyEnd);
  const m = body.match(new RegExp(String.raw`(?<![\w.])(?:this\s*\.\s*)?${name}\s*=(?![=>])`));
  if (!m) return null;
  const from = cls.bodyStart + m.index! + m[0].length;
  const to = source.text.indexOf(";", from);
  return to < 0 ? null : { from, to };
}
