import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CodeGraph, MemoryGraphStore } from "../../src/codegraph/index.js";
import type { EdgeKind } from "../../src/contracts/types.js";
import { DotnetAstExtractor } from "../../src/extractors/dotnet-ast-extractor.js";
import { TypescriptAstExtractor } from "../../src/extractors/typescript-ast-extractor.js";

/** C#/TypeScript parity (spec 006, story 42): equivalent sources must give the same answer. */
type Scenario = {
  name: string;
  /** File name without extension → source. Each scenario gets its own folder; use its own C# namespace. */
  sources: Record<"csharp" | "typescript", Record<string, string>>;
  relations?: EdgeKind[];
  /** Kind of the nodes named in `expected`; `method` by default. */
  nodes?: "class" | "method";
  /** C# member name → its TypeScript name, when the languages' conventions fix different ones. */
  typescriptNames?: Record<string, string>;
  /** `File#symbol` → its outgoing edges as `File#symbol PROVENANCE`, in any order. */
  expected: Record<string, string[]>;
};

const scenarios: Scenario[] = [
  {
    name: "typed injected receiver, with a homonym in another class",
    sources: {
      csharp: {
        A: "namespace Typed; public class A { public void Run() {} }",
        B: "namespace Typed; public class B { public void Run() {} }",
        Caller: "namespace Typed; public class Caller { private readonly A a; public Caller(A a) { this.a = a; } public void Go() { a.Run(); } }",
      },
      typescript: {
        A: "export class A { Run() {} }",
        B: "export class B { Run() {} }",
        Caller: "import { A } from './A.js'; import { B } from './B.js'; export class Caller { constructor(private a: A) {} Go() { this.a.Run(); } }",
      },
    },
    expected: { "Caller#Go": ["A#Run EXTRACTED"] },
  },
  {
    name: "untyped receiver with two candidates",
    sources: {
      csharp: {
        A: "namespace Untyped; public class A { public void Run() {} }",
        B: "namespace Untyped; public class B { public void Run() {} }",
        Caller: "namespace Untyped; public class Caller { public void Go(dynamic x) { x.Run(); } }",
      },
      typescript: {
        A: "export class A { Run() {} }",
        B: "export class B { Run() {} }",
        Caller: "import { A } from './A.js'; import { B } from './B.js'; export class Caller { Go(x: any) { x.Run(); } }",
      },
    },
    expected: { "Caller#Go": ["A#Run AMBIGUOUS", "B#Run AMBIGUOUS"] },
  },
  {
    name: "untyped receiver with a single homonym",
    sources: {
      csharp: {
        A: "namespace Single; public class A { public void Run() {} }",
        Caller: "namespace Single; public class Caller { public void Go(dynamic x) { x.Run(); } }",
      },
      typescript: {
        A: "export class A { Run() {} }",
        Caller: "import { A } from './A.js'; export class Caller { Go(x: any) { x.Run(); } }",
      },
    },
    expected: { "Caller#Go": ["A#Run AMBIGUOUS"] },
  },
  {
    name: "typed receiver whose local type lacks the member, with a homonym in another class",
    sources: {
      csharp: {
        A: "namespace Lacking; public class A { public void Run() {} }",
        Other: "namespace Lacking; public class Other { public void Walk() {} }",
        Caller: "namespace Lacking; public class Caller { public void Go(Other x) { x.Run(); } }",
      },
      typescript: {
        A: "export class A { Run() {} }",
        Other: "export class Other { Walk() {} }",
        Caller: "import { A } from './A.js'; import { Other } from './Other.js'; export class Caller { Go(x: Other) { x.Run(); } }",
      },
    },
    expected: { "Caller#Go": [] },
  },
  {
    name: "caller id collapsed by two classes of one file",
    sources: {
      csharp: {
        A: "namespace Collapsed; public class A { public void Run() {} }",
        Caller: "namespace Collapsed; public class One { public void Go(A a) { a.Run(); } }\npublic class Two { public void Go(A a) { a.Run(); } }",
      },
      typescript: {
        A: "export class A { Run() {} }",
        Caller: "import { A } from './A.js'; export class One { Go(a: A) { a.Run(); } }\nexport class Two { Go(a: A) { a.Run(); } }",
      },
    },
    expected: { "Caller#Go": ["A#Run AMBIGUOUS", "A#Run AMBIGUOUS"] },
  },
  {
    name: "call to the own class",
    sources: {
      csharp: { Caller: "namespace Own; public class Caller { public void Go() { this.Own(); } private void Own() {} }" },
      typescript: { Caller: "export class Caller { Go() { this.Own(); } private Own() {} }" },
    },
    expected: { "Caller#Go": ["Caller#Own EXTRACTED"] },
  },
  {
    name: "nested function and lambda attributed to their container",
    sources: {
      csharp: {
        A: "namespace Nested; public class A { public void Run() {} }",
        Caller: "namespace Nested; public class Caller { public void Go(A a) {\n void Inner() { a.Run(); }\n Action f = () => a.Run();\n} }",
      },
      typescript: {
        A: "export class A { Run() {} }",
        Caller: "import { A } from './A.js'; export class Caller { Go(a: A) {\n function Inner() { a.Run(); }\n const f = () => a.Run();\n} }",
      },
    },
    expected: { "Caller#Go": ["A#Run EXTRACTED", "A#Run EXTRACTED"] },
  },
  {
    name: "typed return feeding another call",
    sources: {
      csharp: {
        A: "namespace Returned; public class A { public void Run() {} }",
        Factory: "namespace Returned; public class Factory { public A Make() { return null; } }",
        Caller: "namespace Returned; public class Caller { public void Go(Factory factory) { var a = factory.Make(); a.Run(); } }",
      },
      typescript: {
        A: "export class A { Run() {} }",
        Factory: "import { A } from './A.js'; export class Factory { Make(): A { return new A(); } }",
        Caller: "import { Factory } from './Factory.js'; export class Caller { Go(factory: Factory) { const a = factory.Make(); a.Run(); } }",
      },
    },
    expected: { "Caller#Go": ["Factory#Make EXTRACTED", "A#Run EXTRACTED"] },
  },
  {
    name: "uncertain return that does not confirm the next receiver",
    sources: {
      csharp: {
        A: "namespace Uncertain; public class A { public void Run() {} }",
        Factory: "namespace Uncertain; public class Factory { public dynamic Make() { return null; } }",
        Caller: "namespace Uncertain; public class Caller { public void Go(Factory factory) { var a = factory.Make(); a.Run(); } }",
      },
      typescript: {
        A: "export class A { Run() {} }",
        Factory: "export class Factory { Make(): any { return null; } }",
        Caller: "import { A } from './A.js'; import { Factory } from './Factory.js'; export class Caller { Go(factory: Factory) { const a = factory.Make(); a.Run(); } }",
      },
    },
    expected: { "Caller#Go": ["Factory#Make EXTRACTED", "A#Run AMBIGUOUS"] },
  },
  {
    name: "base call through the local hierarchy",
    sources: {
      csharp: {
        Parent: "namespace LocalBase; public class Parent { protected void Run() {} }",
        Caller: "namespace LocalBase; public class Caller : Parent { public void Go() { base.Run(); } }",
      },
      typescript: {
        Parent: "export class Parent { protected Run() {} }",
        Caller: "import { Parent } from './Parent.js'; export class Caller extends Parent { Go() { super.Run(); } }",
      },
    },
    expected: { "Caller#Go": ["Parent#Run EXTRACTED"] },
  },
  {
    name: "call inside an interpolated string or template literal",
    sources: {
      csharp: {
        A: "namespace Interpolated; public class A { public string Run() { return null; } }",
        Caller: "namespace Interpolated; public class Caller { public string Go(A a) { return $\"x {a.Run()}\"; } }",
      },
      typescript: {
        A: "export class A { Run() { return ''; } }",
        Caller: "import { A } from './A.js'; export class Caller { Go(a: A) { return `x ${a.Run()}`; } }",
      },
    },
    expected: { "Caller#Go": ["A#Run EXTRACTED"] },
  },
  {
    name: "call on an explicitly created object",
    sources: {
      csharp: {
        A: "namespace Created; public class A { public void Run() {} }",
        Caller: "namespace Created; public class Caller { public void Go() { new A().Run(); new Local().Ping(); } }\npublic class Local { public void Ping() {} }",
      },
      typescript: {
        A: "export class A { Run() {} }",
        Caller: "import { A } from './A.js'; export class Caller { Go() { new A().Run(); new Local().Ping(); } }\nclass Local { Ping() {} }",
      },
    },
    expected: { "Caller#Go": ["A#Run EXTRACTED", "Caller#Ping EXTRACTED"] },
  },
  {
    name: "receiver typed by an interface points to the interface member",
    sources: {
      csharp: {
        IPort: "namespace Ported; public interface IPort { void Run(); }",
        Impl: "namespace Ported; public class Impl : IPort { public void Run() {} }",
        Caller: "namespace Ported; public class Caller { private readonly IPort port; public Caller(IPort port) { this.port = port; } public void Go() { port.Run(); } }",
      },
      typescript: {
        IPort: "export interface IPort { Run(): void }",
        Impl: "import { IPort } from './IPort.js'; export class Impl implements IPort { Run() {} }",
        Caller: "import { IPort } from './IPort.js'; import { Impl } from './Impl.js'; export class Caller { constructor(private port: IPort) {} Go() { this.port.Run(); } }",
      },
    },
    expected: { "Caller#Go": ["IPort#Run EXTRACTED"] },
  },
  ...(["inherits", "implements"] as const).map((relation): Scenario => ({
    name: `base and interface lists become ${relation}`,
    sources: {
      csharp: {
        Parent: `namespace Bases_${relation}; public class Parent {}`,
        IPort: `namespace Bases_${relation}; public interface IPort {}`,
        IWide: `namespace Bases_${relation}; public interface IWide : IPort {}`,
        Child: `namespace Bases_${relation}; public class Child : Parent, IWide {}`,
        Outside: `namespace Bases_${relation}; public class Outside : External.Parent {}`,
      },
      typescript: {
        Parent: "export class Parent {}",
        IPort: "export interface IPort {}",
        IWide: "import { IPort } from './IPort.js'; export interface IWide extends IPort {}",
        Child: "import { Parent } from './Parent.js'; import { IWide } from './IWide.js'; export class Child extends Parent implements IWide {}",
        Outside: "import { Parent } from 'external'; export class Outside extends Parent {}",
      },
    },
    relations: [relation],
    nodes: "class",
    expected: relation === "inherits"
      ? { "Child#Child": ["Parent#Parent EXTRACTED"], "IWide#IWide": ["IPort#IPort EXTRACTED"], "Outside#Outside": [] }
      : { "Child#Child": ["IWide#IWide EXTRACTED"], "IWide#IWide": [], "Outside#Outside": [] },
  })),
  {
    name: "base call with an external base has no edge",
    sources: {
      csharp: {
        A: "namespace ExternalBase; public class A { public void Run() {} }",
        Caller: "namespace ExternalBase; public class Caller : External.Parent { public void Go(A a) { base.Run(); } }",
      },
      typescript: {
        A: "export class A { Run() {} }",
        Caller: "import { Parent } from 'external'; import { A } from './A.js'; export class Caller extends Parent { Go(a: A) { super.Run(); } }",
      },
    },
    expected: { "Caller#Go": [] },
  },
  {
    name: "candidate with incompatible arity is discarded",
    sources: {
      csharp: {
        A: "namespace Arity; public class A { public void Run(int a, int b) {} }",
        B: "namespace Arity; public class B { public void Run(int a, int b = 0) {} }",
        Caller: "namespace Arity; public class Caller { public void Go(dynamic x) { x.Run(1); } }",
      },
      typescript: {
        A: "export class A { Run(a: number, b: number) {} }",
        B: "export class B { Run(a: number, b = 0) {} }",
        Caller: "import { A } from './A.js'; import { B } from './B.js'; export class Caller { Go(x: any) { x.Run(1); } }",
      },
    },
    expected: { "Caller#Go": ["B#Run AMBIGUOUS"] },
  },
  {
    name: "interface member dispatches to its implementation",
    sources: {
      csharp: {
        IPort: "namespace Dispatched; public interface IPort { void Run(); void Stop(); }",
        Base: "namespace Dispatched; public abstract class Base { public void Stop() {} }",
        Impl: "namespace Dispatched; public class Impl : Base, IPort { public void Run() {} }",
        Homonym: "namespace Dispatched; public class Homonym { public void Run() {} }",
      },
      typescript: {
        IPort: "export interface IPort { Run(): void; Stop(): void }",
        Base: "export abstract class Base { Stop() {} }",
        Impl: "import { Base } from './Base.js'; import { IPort } from './IPort.js'; export class Impl extends Base implements IPort { Run() {} }",
        Homonym: "export class Homonym { Run() {} }",
      },
    },
    relations: ["dispatches"],
    expected: { "IPort#Run": ["Impl#Run INFERRED"], "IPort#Stop": ["Base#Stop INFERRED"] },
  },
  {
    name: "command dispatches to its handler",
    sources: {
      csharp: {
        Create: "namespace Commands; public class Create {}",
        Cancel: "namespace Commands; public class Cancel {}",
        CreateHandler: "namespace Commands; public class CreateHandler : External.IHandler<Create> { public void Handle(Create c) {} }",
        CancelHandler: "namespace Commands; public class CancelHandler : External.IHandler<Cancel> { public void Handle(Cancel c) {} }",
        CancelAudit: "namespace Commands; public class CancelAudit : External.IHandler<Cancel> { public void Handle(Cancel c) {} }",
        Caller: "namespace Commands; public class Caller { private readonly External.Bus bus; public void One() { bus.Send(new Create()); } public void Two(Cancel c) { bus.Send(c); } }",
      },
      typescript: {
        Create: "export class Create {}",
        Cancel: "export class Cancel {}",
        CreateHandler: "import { IHandler } from 'external'; import { Create } from './Create.js'; export class CreateHandler implements IHandler<Create> { handle(c: Create) {} }",
        CancelHandler: "import { IHandler } from 'external'; import { Cancel } from './Cancel.js'; export class CancelHandler implements IHandler<Cancel> { handle(c: Cancel) {} }",
        CancelAudit: "import { IHandler } from 'external'; import { Cancel } from './Cancel.js'; export class CancelAudit implements IHandler<Cancel> { handle(c: Cancel) {} }",
        Caller: "import { Bus } from 'external'; import { Create } from './Create.js'; import { Cancel } from './Cancel.js'; export class Caller { constructor(private bus: Bus) {} One() { this.bus.Send(new Create()); } Two(c: Cancel) { this.bus.Send(c); } }",
      },
    },
    relations: ["dispatches"],
    typescriptNames: { Handle: "handle" },
    expected: {
      "Caller#One": ["CreateHandler#Handle INFERRED"],
      "Caller#Two": ["CancelAudit#Handle AMBIGUOUS", "CancelHandler#Handle AMBIGUOUS"],
    },
  },
  {
    name: "command declared as an interface dispatches to its handler",
    sources: {
      csharp: {
        Create: "namespace Contracts; public interface Create {}",
        Other: "namespace Contracts; public interface Other {}",
        CreateHandler: "namespace Contracts; public class CreateHandler : External.IHandler<Create> { public void Handle(Create c) {} }",
        Caller: "namespace Contracts; public class Caller { private readonly External.Bus bus; public void One(Create c) { bus.Send(c); } public void Two(Other c) { bus.Send(c); } }",
      },
      typescript: {
        Create: "export interface Create {}",
        Other: "export interface Other {}",
        CreateHandler: "import { IHandler } from 'external'; import { Create } from './Create.js'; export class CreateHandler implements IHandler<Create> { handle(c: Create) {} }",
        Caller: "import { Bus } from 'external'; import { Create } from './Create.js'; import { Other } from './Other.js'; export class Caller { constructor(private bus: Bus) {} One(c: Create) { this.bus.Send(c); } Two(c: Other) { this.bus.Send(c); } }",
      },
    },
    relations: ["dispatches"],
    typescriptNames: { Handle: "handle" },
    expected: { "Caller#One": ["CreateHandler#Handle INFERRED"], "Caller#Two": [] },
  },
  {
    name: "method group passed as a callback dispatches to the method",
    sources: {
      csharp: {
        Caller: "namespace Callback; public class Caller { public void Go(int Homonym) { Register(this.Handle); Register(Homonym); Register(() => Other()); } private void Register(Action a) {} private void Handle() {} private void Homonym() {} private void Other() {} }",
      },
      typescript: {
        Caller: "export class Caller { Go(Homonym: () => void) { this.Register(this.Handle); this.Register(Homonym); this.Register(() => this.Other()); } private Register(a: () => void) {} private Handle() {} private Homonym() {} private Other() {} }",
      },
    },
    relations: ["dispatches"],
    expected: { "Caller#Go": ["Caller#Handle INFERRED"] },
  },
];

const languages = {
  csharp: { extension: "cs", create: (boundRoot: string) => new DotnetAstExtractor({ boundRoot }) },
  typescript: { extension: "ts", create: (boundRoot: string) => new TypescriptAstExtractor({ boundRoot }) },
} as const;

describe.each(["csharp", "typescript"] as const)("language parity: %s", (language) => {
  const { extension, create } = languages[language];
  let root: string;
  let cg: CodeGraph;
  // One checkout per language, one folder per scenario: building the TypeScript program dominates the cost.
  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), `ncg-parity-${language}-`));
    scenarios.forEach((scenario, index) => {
      for (const [name, source] of Object.entries(scenario.sources[language])) {
        const path = join(root, `s${index}`, `${name}.${extension}`);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, source);
      }
    });
    cg = new CodeGraph({ extractor: create(root), store: new MemoryGraphStore() });
    await cg.rebuild({ repoKey: "language-parity", rootLabel: "fixture" });
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  scenarios.forEach((scenario, index) => {
    it(scenario.name, async () => {
      const names = language === "typescript" ? scenario.typescriptNames : undefined;
      const nodeId = (symbol: string) => {
        const named = symbol.replace(/#(\w+)/, (_, name: string) => `.${extension}#${names?.[name] ?? name}`);
        return `${scenario.nodes ?? "method"}:s${index}/${named}`;
      };
      for (const [caller, targets] of Object.entries(scenario.expected)) {
        const { payload } = await cg.getNeighbors({
          nodeId: nodeId(caller), direction: "outgoing", relationFilter: scenario.relations ?? ["calls"],
        });
        if (!("hops" in payload)) throw new Error(`no hops for ${caller}: ${JSON.stringify(payload)}`);
        expect(payload.hops.map((hop) => `${hop.to} ${hop.provenance}`).sort()).toEqual(targets.map(nodeId).sort());
      }
    });
  });
});
