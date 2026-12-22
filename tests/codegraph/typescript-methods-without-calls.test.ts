import { expect, it } from "vitest";
import { useTypescriptGraph } from "./helpers/typescript-graph.js";

const graph = useTypescriptGraph("typescript-without-calls");

/** Every reason with its sample ids (without `method:`), after checking that each count matches its samples. */
async function reasons(files: Record<string, string>): Promise<Record<string, string[]>> {
  const without = (await (await graph(files)).status()).quality?.methodsWithoutCalls;
  if (!without) throw new Error("status without methodsWithoutCalls");
  return Object.fromEntries(Object.entries(without).map(([reason, { count, sampleIds }]) => {
    expect(count).toBe(sampleIds.length);
    return [reason, sampleIds.map((id) => id.replace("method:", ""))];
  }));
}

it("counts methods with a framework decorator as entry points, by the exact name their module exports", async () => {
  const decorators = [
    "Get", "Post", "Put", "Patch", "Delete", "All", "MessagePattern", "EventPattern", "Cron", "Interval", "Timeout", "OnEvent",
  ];
  const cg = await graph({
    "Listed.ts": `import { ${decorators.join(", ")} } from "framework";
export class Listed {
${decorators.map((name) => `  @${name}("x") on${name}() {}`).join("\n")}
}
`,
  });
  const listed = (await cg.status()).quality?.methodsWithoutCalls;
  expect(listed?.entrypoint).toEqual({
    count: 12,
    sampleIds: [
      "All", "Cron", "Delete", "EventPattern", "Get", "Interval", "MessagePattern", "OnEvent", "Patch", "Post",
    ].map((name) => `method:Listed.ts#on${name}`),
  });
  expect(listed?.unexplained).toEqual({ count: 0, sampleIds: [] });

  expect(await reasons({
    "Forms.ts": `import * as common from "@nestjs/common";
import { Get as Route, Header as Post, UseGuards, GetUser } from "@nestjs/common";
export class Forms {
  @common.Get() namespaced() {}
  @UseGuards(Object) @Route("x") renamed() {}
  @common.Get bare = () => {};
  @Post("x") onlyLooksLikePost() {}
  @GetUser() prefix() {}
  parameter(@common.All() body: unknown) {}
}
`,
  })).toEqual({
    entrypoint: ["Forms.ts#bare", "Forms.ts#namespaced", "Forms.ts#renamed"],
    interfaceMemberWithoutCallers: [],
    implementationWithoutInbound: [],
    unexplained: ["Forms.ts#onlyLooksLikePost", "Forms.ts#parameter", "Forms.ts#prefix"],
  });
});

it("counts top-level main and bootstrap as entry points, and not a method with that name", async () => {
  expect(await reasons({
    "main.ts": "async function bootstrap() { start(); }\nfunction start() {}\nfunction unused() {}\nvoid bootstrap();\n",
    "cli.ts": "export const main = async () => {};\n",
    "App.ts": "export class App { main() {} static bootstrap() {} }\n",
  })).toEqual({
    entrypoint: ["cli.ts#main", "main.ts#bootstrap"],
    interfaceMemberWithoutCallers: [],
    implementationWithoutInbound: [],
    unexplained: ["App.ts#bootstrap", "App.ts#main", "main.ts#unused"],
  });
});

it("tells overrides of an external base from those of a local one, with or without the keyword", async () => {
  expect(await reasons({
    "node_modules/pkg/package.json": '{ "name": "pkg", "types": "index.d.ts" }',
    "node_modules/pkg/index.d.ts": `export declare class Worker { protected run(): void; static create(): void }
export interface Disposable { dispose(): void }
`,
    // Installed package: the checker sees what the base declares.
    "Readable.ts": `import { Worker, Disposable } from "pkg";
export class Job extends Worker { protected run() {} static create() {} extra() {} static make() {} private secret() {} }
export class Resource implements Disposable { dispose() {} }
`,
    // Missing package: only the keyword tells.
    "Missing.ts": `import { Base } from "missing";
export class Far extends Base { protected override tick() {} open() {} protected hidden() {} }
`,
    "Local.ts": `import { Worker } from "pkg";
export abstract class Shape extends Worker { abstract area(): number; protected override run() {} }
`,
    "Derived.ts": `import { Shape } from "./Local.js";
export class Square extends Shape { area() { return 1; } protected override run() {} own() {} static override create() {} }
`,
  })).toEqual({
    entrypoint: ["Derived.ts#create", "Local.ts#run", "Missing.ts#tick", "Readable.ts#create", "Readable.ts#run"],
    interfaceMemberWithoutCallers: [],
    implementationWithoutInbound: [
      "Derived.ts#area", "Derived.ts#run", "Local.ts#area", "Missing.ts#open", "Readable.ts#dispose", "Readable.ts#extra",
    ],
    unexplained: ["Derived.ts#own", "Missing.ts#hidden", "Readable.ts#make", "Readable.ts#secret"],
  });
});

it("separates uncalled interface members, and leaves out what a port or a caller reaches", async () => {
  expect(await reasons({
    "Port.ts": "export interface Port { send(): void; notify: () => void }\n",
    "Adapter.ts": "import type { Port } from './Port.js';\nexport class Adapter implements Port { send() {} notify = () => {}; unused() {} }\n",
    "Client.ts": "import type { Port } from './Port.js';\nexport function main(port: Port) { port.send(); }\n",
  })).toEqual({
    entrypoint: ["Client.ts#main"],
    interfaceMemberWithoutCallers: ["Port.ts#notify"],
    implementationWithoutInbound: [],
    unexplained: ["Adapter.ts#unused"],
  });
});

it("classifies a collapsed id once, by the strongest reason among its declarations", async () => {
  expect(await reasons({
    "Entry.ts": `import { Get } from "@nestjs/common";
export class Plain { list() {} }
export interface Port { list(): void }
export class Controller { @Get() list() {} }
`,
    "Member.ts": "export class Plain { list() {} }\nexport interface Port { list(): void }\n",
  })).toEqual({
    entrypoint: ["Entry.ts#list"],
    interfaceMemberWithoutCallers: ["Member.ts#list"],
    implementationWithoutInbound: [],
    unexplained: [],
  });
});

it("takes a link from the method to itself as incoming, like dotnet-ast", async () => {
  expect(await reasons({
    "recursive.ts": "export function walk(n: number) { if (n) walk(n - 1); }\n",
    "Homonyms.ts": "interface Port { send(): void }\nexport class Adapter implements Port { send() {} }\n",
  })).toEqual({
    entrypoint: [], interfaceMemberWithoutCallers: [], implementationWithoutInbound: [], unexplained: [],
  });
});

it("leaves accessors out, since their reads are not measured, but not a method that shares their id", async () => {
  expect(await reasons({
    "Accessors.ts": `import { Base } from "missing";
export class Accessors extends Base { get size() { return 1; } set size(n) {} override get far() { return 1; } }
`,
    "Shared.ts": "export class Reader { get item() { return 1; } }\nexport class Plain { item() {} }\n",
  })).toEqual({
    entrypoint: [], interfaceMemberWithoutCallers: [], implementationWithoutInbound: [], unexplained: ["Shared.ts#item"],
  });
});

it("does not invent an entry point for a command handler that nobody local reaches", async () => {
  expect(await reasons({
    "Handlers.ts": `import { CommandHandler, EventsHandler, ICommandHandler } from "@nestjs/cqrs";
export class Create {}
@CommandHandler(Create) export class ByInterface implements ICommandHandler<Create> { execute(command: Create) {} }
@EventsHandler(Create) export class ByDecorator { handle(event: Create) {} }
`,
  })).toEqual({
    entrypoint: [],
    interfaceMemberWithoutCallers: [],
    implementationWithoutInbound: ["Handlers.ts#execute"],
    unexplained: ["Handlers.ts#handle"],
  });
});

it("keeps test callbacks out, though the declarations of a test file are classified", async () => {
  expect(await reasons({
    "checkout.ts": `export interface Orders { save(id: string): Promise<void> }
export class Checkout {
  constructor(private orders: Orders) {}
  async pay(id: string) { await this.orders.save(id); }
}
export async function main(orders: Orders) { await new Checkout(orders).pay("1"); }
`,
    "checkout.test.ts": `import { beforeEach, describe, expect, it, test, vi } from "vitest";
import { Checkout, type Orders } from "./checkout.js";

describe("Checkout", () => {
  class FakeOrders implements Orders {
    saved: string[] = [];
    async save(id: string) { this.saved.push(id); }
    neverUsed() {}
  }
  let orders: FakeOrders;
  const pay = (id: string) => new Checkout(orders).pay(id);
  beforeEach(() => { orders = new FakeOrders(); });

  it("saves the order", async () => { await pay("1"); expect(orders.saved).toEqual(["1"]); });
  it.each(["1", "2"])("saves %s", async function saves(id) { await pay(id); });
  describe("when saving fails", function () {
    test("rejects", async () => {
      const failing = { save: vi.fn(async () => { throw new Error("down"); }) };
      await expect(new Checkout(failing).pay("1")).rejects.toThrow("down");
    });
  });
});
`,
  })).toEqual({
    entrypoint: ["checkout.ts#main"],
    interfaceMemberWithoutCallers: [],
    implementationWithoutInbound: [],
    unexplained: ["checkout.test.ts#neverUsed"],
  });
});
