const LIMITE_GRATIS = 500;

/** Valor do frete de um pedido, em reais. */
export function calcularFrete({ total, peso, regiao, itens = [] }) {
  const fragil = itens.some((item) => item.fragil);
  if (total >= LIMITE_GRATIS && !fragil) return 0;
  const excedente = Math.max(0, Math.ceil(peso - 2));
  const adicional = regiao === "Norte" ? 10 : 0;
  return 20 + excedente * 5 + adicional;
}
