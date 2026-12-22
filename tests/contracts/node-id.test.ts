import { describe, expect, it } from "vitest";
import { makeNodeId, parseNodeId, qualifyNodeId, splitQualifiedNodeId } from "../../src/contracts/node-id.js";

describe("Node.id (Q10)", () => {
  it("builds a stable id from kind + relative path + symbol", () => {
    expect(
      makeNodeId({
        kind: "method",
        relativePath: "src/orders/OrderService.ts",
        symbol: "PlaceOrder",
      }),
    ).toBe("method:src/orders/OrderService.ts#PlaceOrder");
  });

  it("normalizes backslashes to forward slashes", () => {
    expect(
      makeNodeId({
        kind: "file",
        relativePath: "src\\orders\\OrderService.ts",
        symbol: "OrderService.ts",
      }),
    ).toBe("file:src/orders/OrderService.ts#OrderService.ts");
  });

  it("round-trips through parseNodeId", () => {
    const id = makeNodeId({
      kind: "class",
      relativePath: "src/payments/IPaymentClient.ts",
      symbol: "IPaymentClient",
    });
    expect(parseNodeId(id)).toEqual({
      kind: "class",
      relativePath: "src/payments/IPaymentClient.ts",
      symbol: "IPaymentClient",
    });
  });

  it("builds data-node ids (ADR-0006): property keeps the path, table/column are upper-cased with no path", () => {
    expect(makeNodeId({ kind: "property", relativePath: "src\\Orders\\Order.cs", symbol: "Order.Total" }))
      .toBe("property:src/Orders/Order.cs#Order.Total");
    expect(makeNodeId({ kind: "table", symbol: "dbo_orders" })).toBe("table:DBO_ORDERS");
    expect(makeNodeId({ kind: "column", symbol: "Orders.Total" })).toBe("column:ORDERS.TOTAL");
    expect(parseNodeId("column:ORDERS.TOTAL")).toEqual({ kind: "column", symbol: "ORDERS.TOTAL" });
    expect(() => parseNodeId("view:ORDERS")).toThrow();
  });

  it("builds channel ids (ADR-0007): lower case, optional destination, no path", () => {
    expect(makeNodeId({ kind: "channel", symbol: "Intranet/Cupom_Legado_In" })).toBe("channel:intranet/cupom_legado_in");
    expect(makeNodeId({ kind: "channel", symbol: "cupom_legado_in" })).toBe("channel:cupom_legado_in");
    expect(parseNodeId("channel:intranet/cupom_legado_in")).toEqual({ kind: "channel", symbol: "intranet/cupom_legado_in" });
    expect(() => parseNodeId("channel:")).toThrow();
  });

  it("qualifies ids by repoKey in graph-set responses (ADR-0007) and splits them back", () => {
    const id = "method:src/Orders/Order.cs#Close";
    expect(qualifyNodeId("gruposonda.cupom", id)).toBe("gruposonda.cupom::method:src/Orders/Order.cs#Close");
    expect(splitQualifiedNodeId("gruposonda.cupom::method:src/Orders/Order.cs#Close")).toEqual({ repoKey: "gruposonda.cupom", nodeId: id });
    expect(() => qualifyNodeId("a::b", id)).toThrow();
    expect(() => qualifyNodeId("", id)).toThrow();
    expect(() => splitQualifiedNodeId(id)).toThrow();
  });
});
