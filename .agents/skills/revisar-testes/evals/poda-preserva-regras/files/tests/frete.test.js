import test from "node:test";
import assert from "node:assert/strict";
import { calcularFrete } from "../src/frete.js";

test("calcularFrete existe", () => {
  assert.equal(typeof calcularFrete, "function");
});

test("frete grátis para pedido de 600", () => {
  assert.equal(calcularFrete({ total: 600, peso: 1, regiao: "Sul" }), 0);
});

test("frete grátis para pedido de 700", () => {
  assert.equal(calcularFrete({ total: 700, peso: 1, regiao: "Sul" }), 0);
});

test("frete grátis para pedido de 1000", () => {
  assert.equal(calcularFrete({ total: 1000, peso: 1, regiao: "Sul" }), 0);
});

test("frete grátis para pedido de 500", () => {
  assert.equal(calcularFrete({ total: 500, peso: 1, regiao: "Sul" }), 0);
});

test("frete pago para pedido de 499,99", () => {
  assert.equal(calcularFrete({ total: 499.99, peso: 1, regiao: "Sul" }), 20);
});

test("frete pago para pedido de 100", () => {
  assert.equal(calcularFrete({ total: 100, peso: 1, regiao: "Sul" }), 20);
});

test("frete de pedido pesado", () => {
  assert.ok(calcularFrete({ total: 100, peso: 4.2, regiao: "Sul" }) > 20);
});

test("frete com peso retorna número", () => {
  assert.equal(typeof calcularFrete({ total: 100, peso: 5, regiao: "Sul" }), "number");
});
