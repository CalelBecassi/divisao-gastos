import { describe, expect, it } from 'vitest'
import { acertar, dividir } from './calculo'

const e = (pessoa: string, proprio = 0, rateia = true) => ({ pessoa, proprio, rateia })
const valores = (r: ReturnType<typeof dividir>) => r.partes.map((p) => p.valor)

describe('dividir', () => {
  it('divide por igual sem perder centavos', () => {
    expect(valores(dividir(10000, [e('a'), e('b'), e('c')]))).toEqual([3334, 3333, 3333])
  })
  it('comida por igual e bebida de cada um', () => {
    expect(valores(dividir(30000, [e('a', 4000), e('b', 2000), e('c')]))).toEqual([12000, 10000, 8000])
  })
  it('quem não rateia paga só o que é dele', () => {
    expect(valores(dividir(10000, [e('a', 1000, false), e('b'), e('c')]))).toEqual([1000, 4500, 4500])
  })
  it('recusa valores que não fecham', () => {
    expect(dividir(1000, [e('a', 1500)]).erro).toMatch('passam')
    expect(dividir(1000, [e('a', 500, false)]).erro).toMatch('Faltam')
  })
})

describe('acertar', () => {
  const zera = (s: { id: string; saldo: number }[]) => {
    const m = new Map(s.map((x) => [x.id, x.saldo]))
    const pix = acertar(s)
    for (const p of pix) {
      m.set(p.de, m.get(p.de)! + p.valor)
      m.set(p.para, m.get(p.para)! - p.valor)
    }
    expect([...m.values()].every((v) => v === 0)).toBe(true)
    return pix.length
  }
  it('usa o mínimo de Pix quando há subgrupos que se anulam', () => {
    // {a,b,c} e {d,e} se resolvem separados: 2 + 1
    const s = [6, -4, -2, 5, -5].map((v, i) => ({ id: 'abcde'[i], saldo: v }))
    expect(zera(s)).toBe(3)
    // O casamento direto usaria 5 aqui
    const t = [7, 6, -5, -5, -2, -1].map((v, i) => ({ id: 'abcdef'[i], saldo: v }))
    expect(zera(t)).toBe(4)
  })
  it('zera saldos quaisquer, com até 20 pessoas', () => {
    for (const n of [2, 7, 16, 20]) {
      const v = Array.from({ length: n - 1 }, (_, i) => ((i * 7919) % 5000) - 2300)
      v.push(-v.reduce((a, b) => a + b, 0))
      expect(zera(v.map((saldo, i) => ({ id: String(i), saldo })))).toBeLessThan(n)
    }
  })
  it('sem saldos não há Pix', () => expect(acertar([{ id: 'a', saldo: 0 }])).toEqual([]))
})
