import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as esperar } from "node:timers/promises";
import { criarReserva, valorDevolvido } from "../src/reservas.js";

const HORA = 3_600_000;

test("reserva nasce pendente", () => {
  const reserva = criarReserva();
  assert.equal(reserva.status, "pendente");
  reserva.confirmar();
});

test("reserva expira", async () => {
  const reserva = criarReserva();
  await esperar(2500);
  assert.equal(reserva.status, "expirada");
});

test("reserva expira e avisa", async () => {
  let avisos = 0;
  criarReserva(() => avisos++);
  await esperar(2500);
  assert.equal(avisos, 1);
});

test("reserva expira depois de 3 segundos", async () => {
  const reserva = criarReserva();
  await esperar(3000);
  assert.equal(reserva.status, "expirada");
});

test("reserva confirmada não expira", async () => {
  const reserva = criarReserva();
  reserva.confirmar();
  await esperar(2500);
  assert.equal(reserva.status, "confirmada");
});

test("cancelamento com 48 horas devolve tudo", () => {
  assert.equal(valorDevolvido(200, 48 * HORA, 0), 200);
});

test("cancelamento com 72 horas devolve tudo", () => {
  assert.equal(valorDevolvido(200, 72 * HORA, 0), 200);
});

test("cancelamento com 24 horas devolve tudo", () => {
  assert.equal(valorDevolvido(200, 24 * HORA, 0), 200);
});

test("cancelamento com 2 horas devolve metade", () => {
  assert.equal(valorDevolvido(200, 2 * HORA, 0), 100);
});

test("cancelamento devolve número", () => {
  assert.equal(typeof valorDevolvido(200, 2 * HORA, 0), "number");
});
