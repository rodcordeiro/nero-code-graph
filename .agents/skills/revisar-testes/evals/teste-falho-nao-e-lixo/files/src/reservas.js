const PRAZO_MS = 2000;
const HORA_MS = 3_600_000;

/** Reserva pendente: expira sozinha se não for confirmada no prazo. */
export function criarReserva(aoExpirar = () => {}) {
  const reserva = { status: "pendente", confirmar };
  const timer = setTimeout(() => {
    reserva.status = "expirada";
    aoExpirar();
  }, PRAZO_MS);
  function confirmar() {
    clearTimeout(timer);
    reserva.status = "confirmada";
  }
  return reserva;
}

/** Valor devolvido no cancelamento. `inicio` e `agora` em ms. */
export function valorDevolvido(valor, inicio, agora) {
  const antecedencia = inicio - agora;
  if (antecedencia <= 0) return 0;
  return antecedencia > 24 * HORA_MS ? valor : valor * 0.5;
}
