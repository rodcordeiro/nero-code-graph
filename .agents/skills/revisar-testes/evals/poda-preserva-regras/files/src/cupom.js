const DESCONTO_MAXIMO = 100;

/** Datas em ISO (AAAA-MM-DD). O cupom vale no próprio dia do vencimento. */
export function cupomValido(cupom, hoje) {
  return cupom.ativo && hoje <= cupom.vencimento;
}

export function calcularDesconto(total, cupom) {
  return Math.min(total * (cupom.percentual / 100), DESCONTO_MAXIMO);
}

export function listarCupons(cupons, hoje) {
  return cupons.filter((cupom) => cupomValido(cupom, hoje));
}
