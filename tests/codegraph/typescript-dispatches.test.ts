import { describe, expect, it } from "vitest";
import type { CodeGraph } from "../../src/codegraph/index.js";
import type { EdgeKind } from "../../src/contracts/types.js";
import { useTypescriptGraph } from "./helpers/typescript-graph.js";

const graph = useTypescriptGraph("typescript-dispatches");

/** Outgoing edges of a method as `file:line target provenance`, sorted. */
async function edgesFrom(cg: CodeGraph, symbol: string, kind: EdgeKind = "dispatches"): Promise<string[]> {
  const { payload } = await cg.getNeighbors({ nodeId: `method:${symbol}`, direction: "outgoing", relationFilter: [kind] });
  if (!("hops" in payload)) throw new Error(`no hops for ${symbol}: ${JSON.stringify(payload)}`);
  return payload.hops
    .map((hop) => `${hop.evidence?.file}:${hop.evidence?.line} ${hop.to.replace("method:", "")} ${hop.provenance}`)
    .sort();
}

describe("TypeScript interface member to implementation", () => {
  it("links each compatible form of implementation, evidenced at the implementing class", async () => {
    const cg = await graph({
      "Port.ts": "export interface Port { run(id: number, note: string): void; done: (id: number) => void }\n",
      "Fewer.ts": `import type { Port } from "./Port.js";

export class Fewer implements Port {
  run() {}
  done(id: number) {}
}
`,
      "Fields.ts": `import type { Port } from "./Port.js";
export class Fields implements Port {
  run = (id: number) => {};
  get done() { return () => {}; }
}
`,
      "Structural.ts": "export class Structural { run() {} done() {} }\n",
    });
    expect(await edgesFrom(cg, "Port.ts#run")).toEqual([
      "Fewer.ts:3 Fewer.ts#run INFERRED",
      "Fields.ts:2 Fields.ts#run INFERRED",
    ]);
    expect(await edgesFrom(cg, "Port.ts#done")).toEqual([
      "Fewer.ts:3 Fewer.ts#done INFERRED",
      "Fields.ts:2 Fields.ts#done INFERRED",
    ]);
    expect((await cg.status()).quality?.dispatchLinks).toBe(4);
  });

  it("reaches indirect implementers and inherited implementations, once per pair", async () => {
    const cg = await graph({
      "Port.ts": "export interface Port { save(): void; remove(): void }\nexport interface Wide extends Port {}\n",
      "Base.ts": "export abstract class Base { remove() {} }\n",
      "A.ts": `import { Base } from "./Base.js";
import type { Wide } from "./Port.js";
export class A extends Base implements Wide { save() {} }
`,
      "B.ts": `import { Base } from "./Base.js";
import type { Port } from "./Port.js";
export class B extends Base implements Port { save() {} }
`,
      "C.ts": "import { B } from './B.js';\nexport class C extends B { override save() {} }\n",
    });
    expect(await edgesFrom(cg, "Port.ts#save")).toEqual([
      "A.ts:3 A.ts#save INFERRED",
      "B.ts:3 B.ts#save INFERRED",
      "C.ts:2 C.ts#save INFERRED",
    ]);
    expect(await edgesFrom(cg, "Port.ts#remove")).toEqual(["A.ts:3 Base.ts#remove INFERRED"]);
  });

  it("compares with the instantiated interface, also through generic interfaces and bases", async () => {
    const cg = await graph({
      "tsconfig.json": '{ "compilerOptions": { "strict": true } }',
      "Repo.ts": `export interface Repo<T> { save: (item: T) => void; find(id: number): T; same: (other: this) => boolean }
export interface Named<K> extends Repo<{ name: K }> {}
`,
      "User.ts": `import type { Named, Repo } from "./Repo.js";
type User = { name: string };
export class Users implements Named<string> {
  save = (item: User) => {};
  find(): User { return { name: "" }; }
  same = (other: this) => true;
}
export abstract class Base<T> implements Repo<T> {
  abstract save: (item: T) => void;
  abstract find(id: number): T;
  abstract same: (other: this) => boolean;
}
`,
      "Child.ts": `import { Base } from "./User.js";
export class Child extends Base<number> {
  save = (item: number) => {};
  find() { return 1; }
  same = () => true;
}
`,
    });
    for (const name of ["save", "find", "same"]) {
      expect(await edgesFrom(cg, `Repo.ts#${name}`), name).toEqual([
        `Child.ts:2 Child.ts#${name} INFERRED`,
        `User.ts:3 User.ts#${name} INFERRED`,
      ]);
    }
  });

  it("ignores members that implement nothing, and what they hide in the base", async () => {
    const cg = await graph({
      "Port.ts": "export interface Port { run(id: number): number }\n",
      "Base.ts": "export class Base { run(id: number) { return id; } }\n",
      "Impl.ts": `import { Base } from "./Base.js";
import type { Port } from "./Port.js";
export abstract class Abstract extends Base implements Port { abstract run(id: number): number }
export class Static implements Port { static run(id: number) { return id; } }
export class Hash implements Port { #run(id: number) { return id; } }
`,
      "Private.ts": "import type { Port } from './Port.js';\nexport class Private implements Port { private run(id: number) { return id; } }\n",
      "Text.ts": "import type { Port } from './Port.js';\nexport class Text implements Port { run(id: string) { return id; } }\n",
      "More.ts": "import type { Port } from './Port.js';\nexport class More implements Port { run(id: number, extra: number) { return id; } }\n",
    });
    expect(await edgesFrom(cg, "Port.ts#run")).toEqual([]);
  });

  it("counts members without implementation, of interfaces without any relation too", async () => {
    const cg = await graph({
      "Port.ts": "export interface Port { run(): void; missing?(): void; size: number }\n",
      "Lonely.ts": "export interface Lonely { call(): void }\n",
      "Impl.ts": "import type { Port } from './Port.js';\nexport class Impl implements Port { size = 1; run() {} own() {} }\n",
    });
    expect((await cg.status()).quality?.interfaceMethodsWithoutImplementation).toEqual({
      count: 2, sampleIds: ["method:Lonely.ts#call", "method:Port.ts#missing"],
    });
  });
});

describe("TypeScript command to handler", () => {
  const commands = {
    "commands.ts": `export class Create { constructor(readonly id = 1) {} }
export class Cancel { constructor(readonly id = 1) {} }
export class Orphan { constructor(readonly id = 1) {} }
`,
    "CreateHandler.ts": `import { type ICommandHandler } from "@nestjs/cqrs";
import { Create } from "./commands.js";
export class CreateHandler implements ICommandHandler<Create, number> { async execute(command: Create) { return 1; } }
`,
    "CancelHandler.ts": `import { CommandHandler as Handles } from "@nestjs/cqrs";
import { Cancel } from "./commands.js";
@Handles(Cancel)
export class CancelHandler { async execute(command: Cancel) {} }
`,
    // A decorator that registers no handler: its argument is not a command of the class.
    "Other.ts": `import { UseFilters } from "@nestjs/common";
import { Orphan } from "./commands.js";
@UseFilters(Orphan)
export class Other { execute() {} }
`,
  };

  it("finds the handler by generic base or decorator, and by the declared command, not by its shape", async () => {
    const cg = await graph({
      ...commands,
      "Controller.ts": `import { CommandBus } from "@nestjs/cqrs";
import { Create, Cancel, Orphan } from "./commands.js";
import { CancelHandler } from "./CancelHandler.js";
export class Controller {
  constructor(private bus: CommandBus) {}
  create(command?: Create) { return this.bus.execute(command); }
  cancel() { return this.bus.execute(new Cancel()); }
  none(unknown: any) {
    this.bus.execute(new Orphan());
    this.bus.execute(unknown);
    this.bus.execute({ id: 1 });
    this.bus.register(Create);
  }
}
`,
    });
    expect(await edgesFrom(cg, "Controller.ts#create")).toEqual(["Controller.ts:6 CreateHandler.ts#execute INFERRED"]);
    expect(await edgesFrom(cg, "Controller.ts#cancel")).toEqual(["Controller.ts:7 CancelHandler.ts#execute INFERRED"]);
    expect(await edgesFrom(cg, "Controller.ts#none")).toEqual([]);
    // The delivery itself keeps the rules of an unresolved call: never confirmed.
    expect(await edgesFrom(cg, "Controller.ts#cancel", "calls")).toEqual(["Controller.ts:7 CancelHandler.ts#execute AMBIGUOUS"]);
  });

  it("marks every handler AMBIGUOUS when an event has several, each registered for several events", async () => {
    const cg = await graph({
      "events.ts": "export class Created {}\nexport class Removed {}\n",
      "Mail.ts": `import * as cqrs from "@nestjs/cqrs";
import { Created, Removed } from "./events.js";
@cqrs.EventsHandler(Created, Removed)
export class Mail { handle(event: Created | Removed) {} }
`,
      "Audit.ts": `import type { IEventHandler } from "@nestjs/cqrs";
import { Created } from "./events.js";
export class Audit implements IEventHandler<Created> { handle(event: Created) {} }
`,
      "Service.ts": `import { Created, Removed } from "./events.js";
export function create(bus: any) { bus.publish(new Created()); }
export function remove(bus: any) { bus.publish(new Removed()); }
export function both(bus: any) { bus.publish(new Created()); bus.publish(new Removed()); }
`,
    });
    expect(await edgesFrom(cg, "Service.ts#create")).toEqual([
      "Service.ts:2 Audit.ts#handle AMBIGUOUS",
      "Service.ts:2 Mail.ts#handle AMBIGUOUS",
    ]);
    expect(await edgesFrom(cg, "Service.ts#remove")).toEqual(["Service.ts:3 Mail.ts#handle INFERRED"]);
    // The pair with Mail is certain for Removed only: the uncertain delivery wins.
    expect(await edgesFrom(cg, "Service.ts#both")).toEqual([
      "Service.ts:4 Audit.ts#handle AMBIGUOUS",
      "Service.ts:4 Mail.ts#handle AMBIGUOUS",
    ]);
  });

  it("takes an interface, or an alias of one local type, as the command, never by its shape", async () => {
    const cg = await graph({
      "commands.ts": `export interface Create { id: number }
export interface Update { id: number }
export class Cancel {}
export type Stop = Cancel;
export type Shape = { id: number };
`,
      "Create.ts": `import type { Create } from "./commands.js";
export class CreateHandler implements IHandler<Create> { handle(command: Create) {} }
`,
      "Stop.ts": `import type { Stop } from "./commands.js";
export class StopHandler implements IHandler<Stop> { handle(command: Stop) {} }
`,
      "Shape.ts": `import type { Shape } from "./commands.js";
export class ShapeHandler implements IHandler<Shape> { handle(command: Shape) {} }
`,
      "Service.ts": `import { Cancel, type Create, type Shape, type Update } from "./commands.js";
type Renamed = Create;
export function create(bus: any, command: Renamed) { bus.send(command); }
export function stop(bus: any) { bus.send(new Cancel()); }
export function none(bus: any, update: Update, shape: Shape) { bus.send(update); bus.send(shape); bus.send({ id: 1 }); }
`,
    });
    expect(await edgesFrom(cg, "Service.ts#create")).toEqual(["Service.ts:3 Create.ts#handle INFERRED"]);
    expect(await edgesFrom(cg, "Service.ts#stop")).toEqual(["Service.ts:4 Stop.ts#handle INFERRED"]);
    expect(await edgesFrom(cg, "Service.ts#none")).toEqual([]);
  });

  it("links a caller and a handler once, preferring the call that takes the command first", async () => {
    const cg = await graph({
      ...commands,
      "Service.ts": `import { Create } from "./commands.js";
export function deliver(bus: any, log: any, command: Create) {
  log.info("received", command);
  bus.execute(command);
  bus.execute(command);
}
export function onlyLogs(log: any, command: Create) {
  log.info("a", command);
  log.info("b", command);
}
`,
      "Twins.ts": `import { Create } from "./commands.js";
export class One { send(bus: any) { bus.execute(new Create()); } }
export class Two { send() {} }
`,
    });
    expect(await edgesFrom(cg, "Service.ts#deliver")).toEqual(["Service.ts:4 CreateHandler.ts#execute INFERRED"]);
    expect(await edgesFrom(cg, "Service.ts#onlyLogs")).toEqual(["Service.ts:8 CreateHandler.ts#execute INFERRED"]);
    expect(await edgesFrom(cg, "Twins.ts#send")).toEqual(["Twins.ts:2 CreateHandler.ts#execute AMBIGUOUS"]);
    expect((await cg.status()).quality?.dispatchLinks).toBe(3);
  });

  it("does not link a handler that forwards its own command to itself, nor an external command", async () => {
    const cg = await graph({
      "node_modules/pkg/package.json": '{ "name": "pkg", "types": "index.d.ts" }',
      "node_modules/pkg/index.d.ts": "export declare class External { id: number }\n",
      "commands.ts": commands["commands.ts"],
      "Handler.ts": `import { External } from "pkg";
import { Create, Cancel } from "./commands.js";
import type { ICommandHandler } from "@nestjs/cqrs";
export class Handler implements ICommandHandler<Create> {
  execute(command: Create) { audit(command); audit(new Cancel()); audit(new External()); }
}
export class ExternalHandler implements ICommandHandler<External> { handle(command: External) {} }
function audit(value: unknown) {}
`,
      "Next.ts": `import { CommandHandler } from "@nestjs/cqrs";
import { Cancel } from "./commands.js";
@CommandHandler(Cancel)
export class Next { execute(command: Cancel) {} }
`,
    });
    expect(await edgesFrom(cg, "Handler.ts#execute")).toEqual(["Handler.ts:5 Next.ts#execute INFERRED"]);
  });
});

it("links an implementation once through a deep lattice of interfaces, without walking every path", async () => {
  // The checker itself is slow on a much deeper lattice; at this depth, walking every path takes over 10 s.
  const depth = 21;
  const levels = Array.from({ length: depth }, (_, level) => level === depth - 1
    ? `interface L${level} extends Top {}\ninterface R${level} extends Top {}`
    : `interface L${level} extends L${level + 1}, R${level + 1} {}\ninterface R${level} extends L${level + 1}, R${level + 1} {}`);
  const cg = await graph({
    "Top.ts": "export interface Top { save(): void }\n",
    "Impl.ts": `import type { Top } from "./Top.js";\n${levels.join("\n")}\nexport class Impl implements L0, R0 { save() {} }\n`,
  });
  expect(await edgesFrom(cg, "Top.ts#save")).toEqual([`Impl.ts:${2 * depth + 2} Impl.ts#save INFERRED`]);
});

it("lets shortestPath go from the controller to the concrete repository through service and port", async () => {
  const cg = await graph({
    "Repo.ts": "export interface Repo { save(): void }\n",
    "SqlRepo.ts": "import type { Repo } from './Repo.js';\nexport class SqlRepo implements Repo { save() {} }\n",
    "Service.ts": "import type { Repo } from './Repo.js';\nexport class Service { constructor(private repo: Repo) {} create() { this.repo.save(); } }\n",
    "Controller.ts": "import { Service } from './Service.js';\nexport class Controller { constructor(private service: Service) {} post() { this.service.create(); } }\n",
  });
  const { payload } = await cg.shortestPath("method:Controller.ts#post", "method:SqlRepo.ts#save");
  expect(payload).toEqual({ hops: [
    expect.objectContaining({ to: "method:Service.ts#create", kind: "calls", provenance: "EXTRACTED" }),
    expect.objectContaining({ to: "method:Repo.ts#save", kind: "calls", provenance: "EXTRACTED" }),
    expect.objectContaining({ to: "method:SqlRepo.ts#save", kind: "dispatches", provenance: "INFERRED" }),
  ] });
});
