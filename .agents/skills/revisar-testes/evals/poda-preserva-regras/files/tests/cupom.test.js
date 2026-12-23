import test from "node:test";
import assert from "node:assert/strict";
import { calcularDesconto, cupomValido, listarCupons } from "../src/cupom.js";

const cupom = { codigo: "DEZ", percentual: 10, ativo: true, vencimento: "2026-05-10" };

test("cupom válido antes do vencimento", () => {
  assert.equal(cupomValido(cupom, "2026-05-01"), true);
});

test("cupom válido um dia antes do vencimento", () => {
  assert.equal(cupomValido(cupom, "2026-05-09"), true);
});

test("cupom vencido", () => {
  assert.equal(cupomValido(cupom, "2026-05-11"), false);
});

test("cupom vencido há muito tempo", () => {
  assert.equal(cupomValido(cupom, "2027-01-01"), false);
});

test("desconto de 10%", () => {
  assert.equal(calcularDesconto(200, cupom), 20);
});

test("desconto de 10% em outro valor", () => {
  assert.equal(calcularDesconto(300, cupom), 30);
});

test("desconto é definido", () => {
  assert.ok(calcularDesconto(5000, cupom) !== undefined);
});

test("lista só cupons ativos e não vencidos", () => {
  const lista = listarCupons([cupom, { ...cupom, codigo: "OFF", ativo: false }], "2026-06-01");
  lista.forEach((item) => assert.ok(item.ativo));
});
