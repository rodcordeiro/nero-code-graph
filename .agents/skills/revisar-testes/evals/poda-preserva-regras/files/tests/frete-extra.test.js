import test from "node:test";
import assert from "node:assert/strict";
import { calcularFrete } from "../src/frete.js";

const pedido = { total: 100, peso: 1, regiao: "Norte" };

test("o pedido de exemplo é do Norte", () => {
  assert.equal(pedido.regiao, "Norte");
});

test("frete do Norte", () => {
  assert.equal(calcularFrete(pedido), 30);
});

test("frete do Norte de novo", () => {
  assert.equal(calcularFrete({ total: 200, peso: 2, regiao: "Norte" }), 30);
});

test("frete grátis para pedido grande", () => {
  assert.equal(calcularFrete({ total: 800, peso: 1, regiao: "Sul" }), 0);
});

test("frete grátis para pedido grande 2", () => {
  assert.equal(calcularFrete({ total: 800, peso: 1, regiao: "Norte" }), 0);
});

test("pedido com item frágil não lança", () => {
  assert.doesNotThrow(() => calcularFrete({ total: 900, peso: 1, regiao: "Sul", itens: [{ fragil: true }] }));
});
