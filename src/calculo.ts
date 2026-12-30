// Tudo em centavos inteiros.
export type Entrada = { pessoa: string; proprio: number; rateia: boolean }
export type Parte = Entrada & { valor: number }
export type Pagamento = { de: string; para: string; valor: number }

/** Cada um paga o que é só seu; o que sobra do total é dividido por igual entre quem rateia. */
export function dividir(total: number, entradas: Entrada[]): { partes: Parte[]; comum: number; erro?: string } {
  const comum = total - entradas.reduce((s, e) => s + e.proprio, 0)
  const rateiam = entradas.filter((e) => e.rateia).length
  let erro: string | undefined
  if (total <= 0) erro = 'Informe o valor total.'
  else if (!entradas.length) erro = 'Escolha quem participa.'
  else if (comum < 0) erro = `Os valores individuais passam do total em ${reais(-comum)}.`
  else if (comum > 0 && !rateiam) erro = `Faltam ${reais(comum)} para fechar o total.`
  if (erro) return { partes: entradas.map((e) => ({ ...e, valor: e.proprio })), comum, erro }

  const cota = rateiam ? Math.floor(comum / rateiam) : 0
  let resto = rateiam ? comum % rateiam : 0
  const partes = entradas.map((e) => {
    if (!e.rateia) return { ...e, valor: e.proprio }
    const centavo = resto > 0 ? 1 : 0
    resto -= centavo
    return { ...e, valor: e.proprio + cota + centavo }
  })
  return { partes, comum }
}

/**
 * Menor número de Pix que zera os saldos (positivo = tem a receber).
 * Separar as pessoas no máximo de subgrupos que já somam zero economiza um Pix por subgrupo.
 */
export function acertar(saldos: { id: string; saldo: number }[]): Pagamento[] {
  const abertos = saldos.filter((s) => s.saldo !== 0)
  // Acima de 16 pessoas com saldo a busca exata pesa no celular; o casamento direto ainda usa no máximo n-1 Pix.
  const grupos = abertos.length <= 16 ? separar(abertos) : [abertos]
  return grupos.flatMap(casar)
}

function separar<T extends { saldo: number }>(xs: T[]): T[][] {
  const n = xs.length
  if (!n) return []
  const cheio = (1 << n) - 1
  const soma = new Float64Array(cheio + 1)
  const qtd = new Uint8Array(cheio + 1)
  const ultimo = new Int8Array(cheio + 1)
  for (let m = 1; m <= cheio; m++) {
    const baixo = 31 - Math.clz32(m & -m)
    soma[m] = soma[m & (m - 1)] + xs[baixo].saldo
    let melhor = -1
    for (let i = 0; i < n; i++) {
      if (m & (1 << i) && qtd[m ^ (1 << i)] > melhor) {
        melhor = qtd[m ^ (1 << i)]
        ultimo[m] = i
      }
    }
    qtd[m] = melhor + (soma[m] === 0 ? 1 : 0)
  }
  const grupos: T[][] = []
  let atual: T[] = []
  for (let m = cheio; m; m ^= 1 << ultimo[m]) {
    if (soma[m] === 0 && atual.length) {
      grupos.push(atual)
      atual = []
    }
    atual.push(xs[ultimo[m]])
  }
  grupos.push(atual)
  return grupos
}

function casar(xs: { id: string; saldo: number }[]): Pagamento[] {
  const devem = xs.filter((x) => x.saldo < 0).map((x) => ({ id: x.id, v: -x.saldo })).sort((a, b) => b.v - a.v)
  const recebem = xs.filter((x) => x.saldo > 0).map((x) => ({ id: x.id, v: x.saldo })).sort((a, b) => b.v - a.v)
  const pix: Pagamento[] = []
  let i = 0
  let j = 0
  while (i < devem.length && j < recebem.length) {
    const valor = Math.min(devem[i].v, recebem[j].v)
    pix.push({ de: devem[i].id, para: recebem[j].id, valor })
    if (!(devem[i].v -= valor)) i++
    if (!(recebem[j].v -= valor)) j++
  }
  return pix
}

export const reais = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
