import { createClient } from '@supabase/supabase-js'
import type { Pagamento, Parte } from './calculo'

export type Pessoa = { id: string; nome: string; saldo: number; codigo?: string }
export type ParteSalva = Parte & { pago: boolean; acerto: string | null; no_acerto: boolean }
export type Forma = 'pix' | 'debito' | 'credito'
export type Conta = {
  id: string; descricao: string; data: string; pagador: string; total: number; partes: ParteSalva[]
  /** Nulo nas contas lançadas antes de existir a forma de pagamento. */
  forma: Forma | null
  /** Só no crédito: até quando quem pagou aceita receber. */
  receber_ate: string | null
}
export type Transferencia = Pagamento & { id: string; acerto: string | null; em_bloco: boolean; feita_em: string }
export type Estado = { nome: string; versao: number; canal: string; eu: string; admin: boolean; pessoas: Pessoa[]; contas: Conta[]; transferencias: Transferencia[] }

const supabase = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_KEY, {
  auth: { persistSession: false },
})

export class ErroDeRede extends Error {}

export async function chamar(funcao: string, codigo: string, args: object = {}): Promise<Estado> {
  const { data, error } = await supabase
    .rpc(funcao, { p_codigo: codigo, ...args })
    .abortSignal(AbortSignal.timeout(12000)) // sinal fraco pode deixar o pedido pendurado para sempre
  if (!error) return data as Estado
  if (error.code === 'P0001') throw new Error(error.message)
  console.error(error)
  throw new ErroDeRede('Não deu para falar com o servidor. Confira a internet e tente de novo.')
}

/** Avisa a cada alteração feita por qualquer pessoa do grupo e a cada (re)conexão. */
export function ouvir(canal: string, aoMudar: () => void, aoConectar: (ok: boolean) => void) {
  supabase
    .channel(`grupo:${canal}`)
    .on('broadcast', { event: 'mudou' }, aoMudar)
    .subscribe((s) => {
      aoConectar(s === 'SUBSCRIBED')
      if (s === 'SUBSCRIBED') aoMudar()
    })
}
