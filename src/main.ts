import './estilo.css'
import { acertar, dividir, reais, type Entrada, type Pagamento } from './calculo'
import { chamar, ouvir, ErroDeRede, type Conta, type Estado, type Forma } from './dados'

const app = document.querySelector<HTMLDivElement>('#app')!
const folha = document.querySelector<HTMLDialogElement>('#folha')!
const aviso = document.querySelector<HTMLDivElement>('#aviso')!

/** Aceita o código com ou sem hífen, e também o link inteiro colado. */
const limpar = (s: string) => s.slice(s.indexOf('#') + 1).toUpperCase().replace(/[^A-Z0-9]/g, '')
/** O código da pessoa chega pelo link dela e fica guardado no aparelho. */
const codigo = limpar(location.hash) || localStorage.getItem('codigo') || ''
let estado: Estado | undefined
let aba: 'minhas' | 'acerto' | 'contas' | 'pessoas' = 'minhas'
let conectado = true
/** Redesenha a folha aberta quando os dados mudam. Formulários não usam, para não perder o que foi digitado. */
let redesenharFolha: (() => void) | undefined

const h = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const nome = (id: string) => h(estado!.pessoas.find((p) => p.id === id)?.nome ?? '?')
/** Nas frases, a própria pessoa vira "você". */
const quem = (id: string) => (id === estado!.eu ? 'você' : nome(id))
const Quem = (id: string) => (id === estado!.eu ? 'Você' : nome(id))
/**
 * O topo é o céu da hora em que a pessoa abre o app: o sol nasce à esquerda, atravessa e se põe à direita.
 * À noite, a lua faz o mesmo caminho. As cores de cada fase estão no CSS.
 */
function ceu() {
  const agora = new Date()
  const hora = agora.getHours() + agora.getMinutes() / 60
  const fase = hora < 5 || hora >= 19.5 ? 'noite' : hora < 7.5 ? 'amanhecer' : hora < 16.5 ? 'dia' : 'entardecer'
  const t = fase === 'noite' ? ((hora + 4.5) % 24) / 9.5 : (hora - 5) / 14.5
  document.documentElement.dataset.ceu = fase
  pintarBarra()
  return `<div class="astro" aria-hidden="true"><i style="--x:${t.toFixed(3)};--y:${Math.sin(Math.PI * t).toFixed(3)}"></i></div>`
}
/** A barra do navegador continua a cor do alto do céu. */
const pintarBarra = () => {
  document.querySelector<HTMLMetaElement>('meta[name=theme-color]')!.content = getComputedStyle(document.documentElement).getPropertyValue('--alto').trim()
}

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
/** Lista em forma de diário: o dia à esquerda, o que aconteceu nele à direita. */
function porDia(linhas: { data: string; html: string }[]) {
  const datas = [...new Set(linhas.map((l) => l.data))]
  return `<ol class="diario">${datas
    .map((d) => {
      const [, mes, n] = d.split('-').map(Number)
      return `<li><p class="data"><b>${n}</b> ${d === hoje() ? 'hoje' : MESES[mes - 1]}</p><ul class="lista">${linhas
        .filter((l) => l.data === d)
        .map((l) => l.html)
        .join('')}</ul></li>`
    })
    .join('')}</ol>`
}
const eu = () => estado!.pessoas.find((p) => p.id === estado!.eu)!
/** O servidor aplica as mesmas regras; aqui é só para não mostrar botão que seria recusado. */
const posso = (...donos: string[]) => estado!.admin || donos.includes(estado!.eu)
const dia = (iso: string) => iso.split('-').reverse().slice(0, 2).join('/')
const hoje = () => new Date().toLocaleDateString('sv')
const FORMAS: Record<Forma, string> = { pix: 'PIX', debito: 'Débito', credito: 'Crédito' }
/** Prazo de quem pagou no crédito. Fica destacado depois que passa. */
const prazo = (c: Conta) =>
  !c.receber_ate || !abertas(c).length ? '' : c.receber_ate < hoje() ? `<br><span class="vencido">venceu em ${dia(c.receber_ate)}</span>` : `<br><span class="suave">pagar até ${c.receber_ate === hoje() ? 'hoje' : dia(c.receber_ate)}</span>`
const ehParte = (c: Conta, p: { pessoa: string }) => p.pessoa !== c.pagador
const abertas = (c: Conta) => c.partes.filter((p) => ehParte(c, p) && !p.pago && p.valor > 0)

function avisar(texto: string) {
  aviso.textContent = texto
  // Popover fica acima da folha aberta. iPhones antes do iOS 17 não têm; neles o aviso aparece quando a folha fecha.
  const mostrar = (sim: boolean) => (!aviso.showPopover ? (aviso.hidden = !sim) : sim ? aviso.showPopover() : aviso.hidePopover())
  mostrar(false)
  mostrar(true)
  clearTimeout(Number(aviso.dataset.t))
  aviso.dataset.t = String(setTimeout(() => mostrar(false), 5000))
}

function receber(novo: Estado) {
  // Respostas podem chegar fora de ordem.
  if (estado && novo.versao < estado.versao) return
  // Nada mudou: não redesenha, para não tirar o foco nem perder um toque no meio. Só o céu anda.
  if (estado?.versao === novo.versao && desenhadoEm === hoje()) {
    const astro = app.querySelector('.astro')
    if (astro) astro.outerHTML = ceu()
    return
  }
  estado = novo
  desenhar()
  redesenharFolha?.()
}

async function atualizar() {
  try {
    receber(await chamar('estado', codigo))
  } catch (e) {
    if (!(e instanceof ErroDeRede)) entrada('Esse código não vale mais. Peça um novo para quem organiza o grupo.')
    else if (!estado) semRede(e)
  }
}

/** Devolve a mensagem de erro, ou undefined se deu certo. */
async function enviar(funcao: string, args: object): Promise<string | undefined> {
  const botoes = [...document.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
  botoes.forEach((b) => (b.disabled = true))
  try {
    receber(await chamar(funcao, codigo, args))
  } catch (e) {
    void atualizar()
    return (e as Error).message
  } finally {
    botoes.forEach((b) => (b.disabled = false))
  }
}

async function fazer(funcao: string, args: object, certo?: string) {
  const erro = await enviar(funcao, args)
  if (erro ?? certo) avisar((erro ?? certo)!)
  return !erro
}

function semRede(e: Error) {
  app.innerHTML = `<header><h1>Sem conexão</h1>${ceu()}</header><main><div class="vazio"><p>${h(e.message)}</p><p class="suave">O app continua tentando sozinho.</p>
    <button class="botao" data-acao="recarregar">Tentar de novo</button></div></main>`
}

function entrada(erro = '') {
  if (folha.open) folha.close()
  estado = undefined
  localStorage.removeItem('codigo')
  app.innerHTML = `<header><h1>Divisão de gastos</h1>${ceu()}</header><main><form class="vazio" style="justify-items:stretch">
    <label class="campo">Seu código<input class="total" name="codigo" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="200"></label>
    <p class="erro" role="alert">${h(erro)}</p><button class="botao">Entrar</button>
    <p class="suave">Cada pessoa tem o seu. Você também pode colar aqui o link que recebeu. Se não tiver, peça para quem organiza o grupo.</p></form></main>`
  const form = app.querySelector('form')!
  form.onsubmit = async (ev) => {
    ev.preventDefault()
    const digitado = limpar((form.elements.namedItem('codigo') as HTMLInputElement).value)
    try {
      await chamar('estado', digitado)
      localStorage.setItem('codigo', digitado)
      location.reload()
    } catch (e) {
      form.querySelector('.erro')!.textContent = e instanceof ErroDeRede ? e.message : 'Código não encontrado. Confira as letras e tente de novo.'
    }
  }
}

// ---------- Tela principal ----------

let desenhadoEm = ''
function desenhar() {
  desenhadoEm = hoje()
  const focado = app.contains(document.activeElement) ? (document.activeElement as HTMLElement) : undefined
  const e = estado!
  const p = eu()
  const saldo = p.saldo
  document.title = e.nome
  const botaoAba = (a: typeof aba) =>
    `<button data-acao="aba" data-id="${a}" ${a === aba ? 'aria-current="page"' : ''}>${a[0].toUpperCase() + a.slice(1)}</button>`
  app.innerHTML = `
    <header>
      <div class="linha-topo"><p>${h(e.nome)}</p>
        <button class="eu" data-acao="minha-conta">${h(p.nome)}</button></div>
      ${conectado ? '' : '<p class="sem-sinal">Sem conexão. Os valores podem estar desatualizados.</p>'}
      <h1>${saldo ? `${saldo > 0 ? 'Você tem a receber' : 'Você deve'} <span class="num">${reais(Math.abs(saldo))}</span>` : 'Você está <span>em dia</span>'}</h1>
      ${ceu()}
    </header>
    <nav><div>${(['minhas', 'acerto', 'contas', 'pessoas'] as const).map(botaoAba).join('')}</div></nav>
    <main>${aba === 'minhas' ? abaMinhas(e) : aba === 'acerto' ? abaAcerto(e) : aba === 'contas' ? abaContas(e) : abaPessoas(e)}</main>
    ${e.pessoas.length > 1 ? '<div class="nova"><button class="botao" data-acao="nova-conta">Nova conta</button></div>' : ''}`
  if (!focado) return
  // Devolve o foco ao mesmo botão, para quem navega por teclado ou leitor de tela.
  const chave = (el: HTMLElement) => JSON.stringify({ ...el.dataset, em: el.tagName === 'SUMMARY' && el.parentElement!.dataset.conta })
  const alvo = chave(focado)
  ;[...app.querySelectorAll<HTMLElement>('button, summary')].find((el) => chave(el) === alvo)?.focus({ preventScroll: true })
}

/** Contas abertas na aba Minhas, para continuarem abertas quando a tela é redesenhada. */
const expandidas = new Set<string>()

/** Só o que envolve a pessoa, uma linha por conta. */
function abaMinhas(e: Estado) {
  const partes = e.contas.flatMap((c) => abertas(c).map((p) => ({ c, p })))
  const devo = partes.filter((x) => x.p.pessoa === e.eu && !x.p.no_acerto)
  const recebo = partes.filter((x) => x.c.pagador === e.eu && !x.p.no_acerto)
  // Já entraram num Pix do Acerto: marcar de novo descontaria duas vezes.
  const noAcerto = partes.filter((x) => (x.p.pessoa === e.eu || x.c.pagador === e.eu) && x.p.no_acerto)
  const pix = e.transferencias.filter((t) => !t.acerto && (t.de === e.eu || t.para === e.eu))
  if (!devo.length && !recebo.length && !pix.length && !noAcerto.length)
    return '<div class="vazio"><h2>Nenhuma pendência sua</h2><p>Você não deve nada e ninguém deve nada para você.</p></div>'
  const soma = (xs: typeof partes) => xs.reduce((t, x) => t + x.p.valor, 0)
  const porConta = (xs: typeof partes) => [...new Set(xs.map((x) => x.c))].map((c) => ({ c, xs: xs.filter((x) => x.c === c) }))
  const baixa = (x: (typeof partes)[0], texto: string) =>
    `<button class="botao leve curto" data-acao="baixar" data-id="${x.c.id}" data-pessoa="${x.p.pessoa}">${texto}</button>`
  const secao = (titulo: string, xs: typeof partes, linhas: { data: string; html: string }[]) =>
    xs.length ? `<section><h2>${titulo}: <span class="num">${reais(soma(xs))}</span></h2>${porDia(linhas)}</section>` : ''

  return `${secao(
    'Você deve',
    devo,
    devo.map(
      (x) => ({ data: x.c.data, html: `<li class="item"><button class="abre" data-acao="ver-conta" data-id="${x.c.id}"><b>${h(x.c.descricao)}</b><br>
        <span class="num">${reais(x.p.valor)}</span><br><span class="suave">para ${nome(x.c.pagador)}</span>${prazo(x.c)}</button>${baixa(x, 'Já paguei')}</li>` }),
    ),
  )}
    ${secao(
      'Devem para você',
      recebo,
      porConta(recebo).map(
        ({ c, xs }) => ({ data: c.data, html: `<li><details data-conta="${c.id}" ${expandidas.has(c.id) ? 'open' : ''}>
          <summary class="item"><span><b>${h(c.descricao)}</b><br><span class="suave">${xs.length === 1 ? '1 pessoa deve' : `${xs.length} pessoas devem`}</span>${prazo(c)}</span><span class="num">${reais(soma(xs))}</span></summary>
          <ul class="dentro-conta">${xs.map((x) => `<li class="item"><span>${nome(x.p.pessoa)}<br><b class="num">${reais(x.p.valor)}</b></span>${baixa(x, 'Já recebi')}</li>`).join('')}
          <li><button class="item" data-acao="ver-conta" data-id="${c.id}"><span class="link">Ver conta completa</span></button></li></ul></details></li>` }),
      ),
    )}
    ${
      pix.length || noAcerto.length
        ? `<section><h2>Em andamento no Acerto</h2><ul class="lista">
          ${pix.map((t) => `<li class="item"><span>${t.de === e.eu ? `Você pagou ${nome(t.para)}` : `${nome(t.de)} pagou você`}</span><span class="num">${reais(t.valor)}</span></li>`).join('')}
          ${porConta(noAcerto)
            .map(
              ({ c, xs }) => `<li><button class="item" data-acao="ver-conta" data-id="${c.id}"><span><b>${h(c.descricao)}</b><br>
              <span class="suave">${c.pagador === e.eu ? `parte de ${xs.map((x) => nome(x.p.pessoa)).join(', ')}` : `sua parte, para ${nome(c.pagador)}`}</span></span><span class="num">${reais(soma(xs))}</span></button></li>`,
            )
            .join('')}</ul>
          <p class="suave nota">Os Pix registrados já consideram estas contas, então elas não podem ser marcadas de novo. Saem daqui quando o acerto do grupo fechar. Se ainda faltar algo, aparece na aba Acerto.</p></section>`
        : ''
    }
    ${devo.length || recebo.length ? '<p class="suave">Prefere resolver tudo de uma vez? A aba Acerto junta as contas em menos Pix.</p>' : ''}`
}

function abaAcerto(e: Estado) {
  if (e.pessoas.length < 2)
    return `<div class="vazio"><h2>Comece pelo grupo</h2><p>É preciso ter mais alguém no grupo para dividir uma conta.</p>
      ${e.admin ? '<button class="botao" data-acao="aba" data-id="pessoas">Cadastrar pessoas</button>' : ''}</div>`
  const pix = acertar(e.pessoas)
  const temAberto = e.contas.some((c) => abertas(c).length)
  const meus = pix.filter((x) => x.de === e.eu || x.para === e.eu)
  const ordenados = [...meus, ...pix.filter((x) => !meus.includes(x))]

  const quemPaga = pix.length
    ? `<section><h2>Quem paga quem</h2><ul class="lista">${ordenados
        .map(
          (x) => `<li class="trajeto"><p><b>${Quem(x.de)}</b><span class="linha"><span class="num" aria-label="paga ${reais(x.valor)} para">${reais(x.valor)}</span></span><b>${quem(x.para)}</b></p>
          ${posso(x.de, x.para) ? `<button class="botao leve curto" data-acao="pagar" data-de="${x.de}" data-para="${x.para}" data-valor="${x.valor}">Marcar pago</button>` : ''}</li>`,
        )
        .join('')}</ul>
        <p class="suave nota">Já juntei todas as contas em aberto no menor número de Pix. Pagou só uma conta específica? Marque na aba Minhas.</p></section>
        ${meus.length ? '<button class="botao largo" data-acao="acertar-meu">Acertar tudo que é meu</button>' : ''}
        ${e.admin ? '<button class="botao leve largo" data-acao="acertar-tudo">Acertar tudo do grupo</button>' : ''}`
    : temAberto
      ? `<div class="vazio"><h2>As dívidas se anulam</h2><p>Ninguém precisa fazer Pix. Falta só dar baixa nas contas abertas.</p>
         <button class="botao" data-acao="acertar-tudo">Dar baixa em tudo</button></div>`
      : `<div class="vazio"><h2>${e.contas.length ? 'Tudo acertado' : 'Nenhuma conta ainda'}</h2>
         <p>${e.contas.length ? 'Ninguém deve nada no momento.' : 'Lance a primeira conta e os saldos aparecem aqui.'}</p></div>`

  return `${quemPaga}
    <section><h2>Saldo de cada um</h2>${saldos(e)}</section>
    ${historico(e)}`
}

const saldos = (e: Estado) =>
  `<ul class="lista">${[...e.pessoas]
    .sort((a, b) => b.saldo - a.saldo)
    .map((p) => `<li><button class="item" data-acao="ver-pessoa" data-id="${p.id}"><span>${Quem(p.id)}</span>${saldoHtml(p.saldo)}</button></li>`)
    .join('')}</ul>`

const saldoHtml = (s: number) =>
  s === 0
    ? '<span class="suave">em dia</span>'
    : `<span><span class="suave">${s > 0 ? 'recebe' : 'paga'}</span> <b class="num ${s > 0 ? 'recebe' : ''}">${reais(Math.abs(s))}</b></span>`

function historico(e: Estado) {
  const soltas = e.transferencias.filter((t) => !t.acerto)
  const acertos = new Set([
    ...e.transferencias.flatMap((t) => t.acerto ?? []),
    ...e.contas.flatMap((c) => c.partes.flatMap((p) => p.acerto ?? [])),
  ])
  if (!soltas.length && !acertos.size) return ''
  const linha = (t: Pagamento) => `${Quem(t.de)} pagou ${quem(t.para)} <span class="num">${reais(t.valor)}</span>`
  return `<section><h2>Pagamentos feitos</h2><ul class="lista">
    ${soltas.map((t) => `<li class="item"><span>${linha(t)}</span>${posso(t.de, t.para) ? `<button class="botao leve curto" data-acao="desfazer-pagamento" data-id="${t.id}">Desfazer</button>` : ''}</li>`).join('')}
    ${[...acertos]
      .map((a) => {
        const ts = e.transferencias.filter((t) => t.acerto === a)
        const meu = (t: Pagamento) => t.de === e.eu || t.para === e.eu
        const pode = e.admin || (ts.some(meu) && !ts.some((t) => t.em_bloco && !meu(t)))
        return `<li class="item"><span><b>Acerto geral</b><br>${ts.map(linha).join('<br>') || 'As dívidas se anularam, sem Pix.'}</span>
          ${pode ? `<button class="botao leve curto" data-acao="desfazer-acerto" data-id="${a}">Desfazer</button>` : ''}</li>`
      })
      .join('')}</ul></section>`
}

function abaContas(e: Estado) {
  if (!e.contas.length)
    return '<div class="vazio"><h2>Nenhuma conta ainda</h2><p>Pagou o mercado, o bar ou a gasolina? Lance aqui e escolha quem divide.</p></div>'
  const total = e.contas.reduce((s, c) => s + c.total, 0)
  return `<section><h2>Total gasto: <span class="num">${reais(total)}</span></h2>${porDia(e.contas
    .map((c) => {
      const n = abertas(c).length
      return { data: c.data, html: `<li><button class="item" data-acao="ver-conta" data-id="${c.id}">
        <span><b>${h(c.descricao)}</b><br><span class="suave">${Quem(c.pagador)} pagou</span></span>
        <span class="num">${reais(c.total)}<span class="suave">${n ? `${n} em aberto` : 'quitada'}</span></span></button></li>` }
    }))}</section>`
}

function abaPessoas(e: Estado) {
  return `<section><h2>Quem está no grupo</h2>
    ${e.pessoas.length ? `<ul class="lista">${e.pessoas
      .map((p) => `<li class="item"><span>${h(p.nome)}${p.id === e.eu ? ' (você)' : ''}</span>${e.admin ? `<button class="botao leve curto" data-acao="editar-pessoa" data-id="${p.id}">Ver acesso</button>` : ''}</li>`)
      .join('')}</ul>` : '<p class="suave">Ninguém cadastrado ainda.</p>'}</section>
    ${e.admin ? `<button class="botao largo" data-acao="nova-pessoa">Adicionar pessoa</button>
    <p class="suave">Em "Ver acesso" fica o link de cada um. Quem entra por ele só mexe no que é seu. Você organiza o grupo e pode corrigir tudo.</p>` : ''}`
}

// ---------- Folhas ----------

function abrir(titulo: string, corpo: string, redesenhar?: () => void) {
  const rolagem = folha.scrollTop
  folha.innerHTML = `<div class="folha"><div class="topo"><h2>${titulo}</h2>
    <button class="botao leve curto" data-acao="fechar">Fechar</button></div>${corpo}</div>`
  redesenharFolha = redesenhar
  if (folha.open) folha.scrollTop = rolagem
  else folha.showModal()
}
const fechar = () => folha.close()
folha.addEventListener('close', () => {
  redesenharFolha = undefined
  folha.innerHTML = ''
})

function confirmar(titulo: string, texto: string, botao: string, acao: () => Promise<boolean>) {
  abrir(titulo, `${texto}<button class="botao largo" id="sim">${botao}</button>`)
  folha.querySelector<HTMLButtonElement>('#sim')!.onclick = async () => {
    // Fecha mesmo com erro: se os saldos mudaram, é preciso rever os valores antes de confirmar.
    await acao()
    fechar()
  }
}

function verConta(id: string) {
  const c = estado!.contas.find((x) => x.id === id)
  if (!c) return fechar()
  const dono = posso(c.pagador)
  const pagas = c.partes.some((p) => ehParte(c, p) && p.pago)
  abrir(
    h(c.descricao),
    `<p>${Quem(c.pagador)} pagou <b class="num">${reais(c.total)}</b> em ${dia(c.data)}${c.forma ? `, ${c.forma === 'pix' ? 'por PIX' : `no ${FORMAS[c.forma].toLowerCase()}`}` : ''}.${prazo(c)}</p>
    <ul class="lista">${c.partes
      .map((p) => {
        const detalhe = p.no_acerto && !p.pago ? '<br><span class="suave">já entrou num Pix do Acerto</span>' : p.acerto ? '<br><span class="suave">quitada no acerto geral</span>' : p.proprio && p.rateia ? `<br><span class="suave">${reais(p.valor - p.proprio)} dividido + ${reais(p.proprio)} individual</span>` : ''
        const nomeValor = `<span class="nome">${nome(p.pessoa)}${detalhe}</span><span class="num">${reais(p.valor)}</span>`
        return ehParte(c, p)
          ? `<li class="item"><label class="marca" style="flex:1"><input type="checkbox" data-parte="${p.pessoa}" ${p.pago ? 'checked' : ''} ${posso(c.pagador, p.pessoa) && !p.no_acerto && !p.acerto ? '' : 'disabled'}>${nomeValor}</label></li>`
          : `<li class="item"><span class="nome">${nome(p.pessoa)}${detalhe || '<br><span class="suave">pagou a conta</span>'}</span><span class="num">${reais(p.valor)}</span></li>`
      })
      .join('')}</ul>
    <p class="suave">${dono ? `Marque quem já devolveu a parte para ${nome(c.pagador)}.` : `Já devolveu para ${nome(c.pagador)}? Marque a sua parte.`} O saldo de todos muda na hora.</p>
    ${dono && abertas(c).length > 1 && !abertas(c).some((p) => p.no_acerto) ? '<button class="botao largo" id="todos">Marcar todos como pagos</button>' : ''}
    ${dono ? `<div class="acoes"><button class="botao leve" id="editar">Editar</button><button class="botao perigo" id="excluir" ${pagas ? 'disabled' : ''}>Excluir</button></div>` : ''}
    ${dono && pagas ? '<p class="suave">Para mudar valores ou excluir, desfaça antes os pagamentos marcados.</p>' : ''}`,
    () => verConta(id),
  )
  folha.querySelectorAll<HTMLInputElement>('[data-parte]').forEach((i) => {
    i.onchange = async () => {
      i.disabled = true
      await fazer('marcar_parte', { p_conta: id, p_pessoa: i.dataset.parte, p_pago: i.checked })
      if (folha.open && redesenharFolha) redesenharFolha()
    }
  })
  const todos = folha.querySelector<HTMLButtonElement>('#todos')
  if (todos) todos.onclick = () => fazer('marcar_parte', { p_conta: id, p_pessoa: null, p_pago: true })
  if (!dono) return
  folha.querySelector<HTMLButtonElement>('#editar')!.onclick = () => formConta(c)
  folha.querySelector<HTMLButtonElement>('#excluir')!.onclick = () =>
    confirmar('Excluir conta?', `<p>${h(c.descricao)}, ${reais(c.total)}. Ela some para todo o grupo e não dá para recuperar.</p>`, 'Excluir conta', () =>
      fazer('excluir_conta', { p_id: id }, 'Conta excluída.'),
    )
}

function verPessoa(id: string) {
  const e = estado!
  const p = e.pessoas.find((x) => x.id === id)
  if (!p) return fechar()
  const deve = e.contas.filter((c) => c.pagador !== id && abertas(c).some((x) => x.pessoa === id))
  const recebe = e.contas.filter((c) => c.pagador === id && abertas(c).length)
  const lista = (cs: Conta[], valor: (c: Conta) => number, sub: (c: Conta) => string) =>
    `<ul class="lista">${cs
      .map((c) => `<li><button class="item" data-acao="ver-conta" data-id="${c.id}"><span><b>${h(c.descricao)}</b><br><span class="suave">${sub(c)}</span></span><span class="num">${reais(valor(c))}</span></button></li>`)
      .join('')}</ul>`
  const soltas = e.transferencias.some((t) => !t.acerto && (t.de === id || t.para === id))
  abrir(
    h(p.nome),
    `<div>${saldoHtml(p.saldo)}</div>
    ${deve.length ? `<section><h2>Precisa pagar</h2>${lista(deve, (c) => c.partes.find((x) => x.pessoa === id)!.valor, (c) => `para ${nome(c.pagador)}`)}</section>` : ''}
    ${recebe.length ? `<section><h2>Tem a receber</h2>${lista(recebe, (c) => abertas(c).reduce((s, x) => s + x.valor, 0), (c) => abertas(c).map((x) => nome(x.pessoa)).join(', '))}</section>` : ''}
    ${!deve.length && !recebe.length ? '<p>Nenhuma conta em aberto.</p>' : ''}
    ${soltas ? '<p class="suave">O saldo já considera os pagamentos feitos pela aba Acerto.</p>' : ''}`,
    () => verPessoa(id),
  )
}

function formPessoa(id?: string) {
  const p = estado!.pessoas.find((x) => x.id === id)
  const novoId = id ?? crypto.randomUUID()
  abrir(
    p ? h(p.nome) : 'Adicionar pessoa',
    `${p ? `<div class="vazio" style="justify-items:stretch"><p>Código: <b class="codigo">${p.codigo!.slice(0, 4)}-${p.codigo!.slice(4)}</b></p>
      <button class="botao" id="copiar">Copiar link de acesso</button>
      ${p.id === estado!.eu ? '' : '<button class="botao leve" id="trocar">Trocar código</button>'}
      <p class="suave">Mande só para ${h(p.nome)}. Quem tem este link entra como essa pessoa.</p></div>` : ''}<form class="folha" style="padding:0"><label class="campo">Nome<input name="nome" maxlength="40" required autocomplete="off" value="${h(p?.nome ?? '')}"></label>
    <p class="erro" role="alert"></p>
    <button class="botao largo">Salvar</button>
    ${p && p.id !== estado!.eu ? '<button type="button" class="botao perigo largo" id="remover">Remover do grupo</button>' : ''}</form>`,
  )
  const form = folha.querySelector('form')!
  const campo = form.elements.namedItem('nome') as HTMLInputElement
  if (!p) campo.focus()
  form.onsubmit = async (ev) => {
    ev.preventDefault()
    if (!campo.value.trim()) return
    const erro = await enviar('salvar_pessoa', { p_id: novoId, p_nome: campo.value })
    if (erro) form.querySelector('.erro')!.textContent = erro
    else if (p) fechar()
    else formPessoa() // cadastrar várias em sequência
  }
  const copiar = folha.querySelector<HTMLButtonElement>('#copiar')
  if (copiar) copiar.onclick = () => copiarLink(p!.codigo!)
  const trocar = folha.querySelector<HTMLButtonElement>('#trocar')
  if (trocar)
    trocar.onclick = () =>
      confirmar('Trocar código?', `<p>O link atual de ${h(p!.nome)} para de funcionar na hora.</p>`, 'Trocar código', () =>
        fazer('trocar_codigo', { p_id: id }, 'Código trocado. Mande o link novo.'),
      )
  const remover = folha.querySelector<HTMLButtonElement>('#remover')
  if (remover)
    remover.onclick = async () => {
      const erro = await enviar('remover_pessoa', { p_id: id })
      if (erro) form.querySelector('.erro')!.textContent = erro
      else fechar()
    }
}

/** Campo de dinheiro no estilo dos apps de banco: os dígitos entram pela direita. */
const centavos = (i: HTMLInputElement) => Number(i.value.replace(/\D/g, '').slice(0, 9))
const mostrar = (c: number) => (c ? (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '')

function formConta(c?: Conta) {
  const e = estado!
  const id = c?.id ?? crypto.randomUUID()
  const pagador = c?.pagador ?? e.eu
  abrir(
    c ? 'Editar conta' : 'Nova conta',
    `<form class="folha" style="padding:0" novalidate>
      <label class="campo">Valor total (R$)<input class="total num" name="total" inputmode="numeric" autocomplete="off" placeholder="0,00" value="${mostrar(c?.total ?? 0)}"></label>
      <label class="campo">O que foi<input name="descricao" maxlength="80" autocomplete="off" placeholder="Mercado, bar, gasolina" value="${h(c?.descricao ?? '')}"></label>
      <div class="dupla">
        <label class="campo">Quem pagou<select name="pagador">${(e.admin ? e.pessoas : [eu()])
          .map((p) => `<option value="${p.id}" ${p.id === pagador ? 'selected' : ''}>${h(p.nome)}</option>`)
          .join('')}</select></label>
        <label class="campo">Data<input name="data" type="date" value="${c?.data ?? hoje()}"></label>
        <label class="campo">Forma de pagamento<select name="forma"><option value="">Não informar</option>${Object.entries(FORMAS)
          .map(([v, t]) => `<option value="${v}" ${v === c?.forma ? 'selected' : ''}>${t}</option>`)
          .join('')}</select></label>
        <label class="campo" id="prazo">Receber até (opcional)<input name="receber" type="date" value="${c?.receber_ate ?? ''}"></label>
      </div>
      <div><h2>Quem participa</h2>
        <p class="suave" style="margin:4px 0 8px">Dividido por igual. Se alguém consumiu algo sozinho, como bebidas, toque em Ajustar.</p>
        <ul class="lista">${e.pessoas
          .map((p) => {
            const x = c?.partes.find((y) => y.pessoa === p.id)
            const dentro = !c || !!x
            return `<li class="pessoa" data-pessoa="${p.id}" ${x && (x.proprio || !x.rateia) ? 'data-ajuste' : ''}>
              <label class="marca"><input type="checkbox" name="dentro" ${dentro ? 'checked' : ''}><span class="nome">${h(p.nome)}</span><span class="num valor"></span></label><button type="button" class="ajustar" aria-label="Ajustar ${h(p.nome)}">Ajustar</button>
              <div class="extra"><label class="marca"><input type="checkbox" name="rateia" ${x && !x.rateia ? '' : 'checked'}>Divide o resto</label>
              <label class="campo">Individual<input class="num" name="proprio" inputmode="numeric" autocomplete="off" placeholder="0,00" value="${mostrar(x?.proprio ?? 0)}"></label></div></li>`
          })
          .join('')}</ul></div>
      <div class="fecho"><p class="suave" id="conta-resumo"></p><p class="erro" role="alert"></p>
        <button class="botao largo">${c ? 'Salvar alterações' : 'Lançar conta'}</button></div>
    </form>`,
  )
  const form = folha.querySelector('form')!
  const campo = (n: string) => form.elements.namedItem(n) as HTMLInputElement
  const linhas = [...form.querySelectorAll<HTMLLIElement>('[data-pessoa]')]
  const de = (li: HTMLLIElement, n: string) => li.querySelector<HTMLInputElement>(`[name=${n}]`)!
  const erroEl = form.querySelector('.erro')!
  let tentou = false

  const calcular = () => {
    const entradas: Entrada[] = linhas
      .filter((li) => de(li, 'dentro').checked)
      .map((li) => ({ pessoa: li.dataset.pessoa!, proprio: centavos(de(li, 'proprio')), rateia: de(li, 'rateia').checked }))
    return dividir(centavos(campo('total')), entradas)
  }
  /** Ao trocar de crédito para outra forma, a data some da tela e não é enviada. */
  const receberAte = () => (campo('forma').value === 'credito' && campo('receber').value) || null
  const problema = (r: ReturnType<typeof calcular>) =>
    r.erro ??
    (!campo('descricao').value.trim() ? 'Diga o que foi essa conta.' : !campo('data').value ? 'Informe a data.' : receberAte() && receberAte()! < campo('data').value ? 'A data para receber não pode ser antes da conta.' : '')

  const pintar = () => {
    const r = calcular()
    form.querySelector<HTMLElement>('#prazo')!.style.display = campo('forma').value === 'credito' ? '' : 'none'
    campo('receber').min = campo('data').value
    for (const li of linhas) {
      const dentro = de(li, 'dentro').checked
      li.classList.toggle('dentro', dentro)
      const ajuste = dentro && 'ajuste' in li.dataset
      li.querySelector<HTMLElement>('.extra')!.style.display = ajuste ? '' : 'none'
      const botao = li.querySelector<HTMLElement>('.ajustar')!
      botao.style.visibility = dentro ? '' : 'hidden'
      botao.ariaExpanded = String(ajuste)
      const parte = r.partes.find((p) => p.pessoa === li.dataset.pessoa)
      li.querySelector('.valor')!.textContent = parte ? reais(parte.valor) : ''
    }
    const n = r.partes.filter((p) => p.rateia).length
    form.querySelector('#conta-resumo')!.textContent = !r.erro && r.comum && n ? `${reais(r.comum)} por igual entre ${n}` : ''
    // Antes de tentar salvar só reclama do que já está errado, não do que falta preencher.
    erroEl.textContent = tentou ? problema(r) : r.comum < 0 && centavos(campo('total')) ? r.erro! : ''
  }
  // Fechar o ajuste só esconde os campos: o que foi digitado continua valendo e aparece no valor da pessoa.
  for (const li of linhas)
    li.querySelector<HTMLElement>('.ajustar')!.onclick = () => {
      li.toggleAttribute('data-ajuste')
      pintar()
    }
  form.oninput = (ev) => {
    const alvo = ev.target as HTMLInputElement
    if (alvo.name === 'total' || alvo.name === 'proprio') alvo.value = mostrar(centavos(alvo))
    pintar()
  }
  form.onsubmit = async (ev) => {
    ev.preventDefault()
    tentou = true
    const r = calcular()
    pintar()
    if (problema(r)) return
    const erro = await enviar('lancar_conta', {
      p_id: id,
      p_descricao: campo('descricao').value,
      p_data: campo('data').value,
      p_pagador: campo('pagador').value,
      p_total: centavos(campo('total')),
      p_partes: r.partes,
      p_forma: campo('forma').value || null,
      p_receber_ate: receberAte(),
    })
    if (erro) erroEl.textContent = erro
    else {
      fechar()
      avisar(c ? 'Conta atualizada.' : 'Conta lançada.')
    }
  }
  pintar()
  if (!c) campo('total').focus()
}

// ---------- Instalação ----------

type Convite = Event & { prompt(): Promise<unknown> }
let convite: Convite | undefined
const instalado = () => matchMedia('(display-mode: standalone)').matches
const ehIphone = /iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
addEventListener('beforeinstallprompt', (ev) => {
  ev.preventDefault()
  convite = ev as Convite
})
if (import.meta.env.PROD) navigator.serviceWorker?.register('/sw.js').catch(console.error)

// O app instalado fica dias na memória: ao voltar para ele, carrega a versão mais nova.
const carregadoEm = Date.now()
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && navigator.onLine && !folha.open && Date.now() - carregadoEm > 30 * 60000) location.reload()
})

// ---------- Ações ----------

const listaPix = (pix: Pagamento[]) =>
  `<ul class="lista">${pix.map((x) => `<li class="item"><span>${nome(x.de)} paga ${nome(x.para)}</span><span class="num">${reais(x.valor)}</span></li>`).join('')}</ul>`

const copiarLink = (c: string) => {
  const link = `${location.origin}${location.pathname}#${c}`
  return navigator.clipboard.writeText(link).then(
    () => avisar('Link copiado.'),
    () => avisar(`Não deu para copiar. O link é ${link}`),
  )
}

const acoes: Record<string, (d: DOMStringMap) => void> = {
  recarregar: () => location.reload(),
  fechar,
  aba: (d) => {
    aba = d.id as typeof aba
    desenhar()
    scrollTo(0, 0)
  },
  'nova-conta': () => formConta(),
  'ver-conta': (d) => verConta(d.id!),
  'ver-pessoa': (d) => verPessoa(d.id!),
  'nova-pessoa': () => formPessoa(),
  'editar-pessoa': (d) => formPessoa(d.id),
  'minha-conta': () => {
    abrir(h(eu().nome), `<p>Seu código: <b class="codigo">${codigo.slice(0, 4)}-${codigo.slice(4)}</b></p>
      <fieldset class="tema"><legend>Aparência</legend><div>${[['', 'Automático'], ['claro', 'Claro'], ['escuro', 'Escuro']]
        .map(([v, t]) => `<label><input type="radio" name="tema" value="${v}" ${v === (document.documentElement.dataset.tema ?? '') ? 'checked' : ''}>${t}</label>`)
        .join('')}</div></fieldset>
      <p class="suave">O acesso fica guardado neste aparelho. Para entrar em outro, use o mesmo código ou link.</p>
      ${instalado() ? '' : convite ? '<button class="botao largo" id="instalar">Instalar no celular</button>' : `<div class="vazio"><h2>Instalar no celular</h2><p>${
        ehIphone
          ? 'No Safari, toque em Compartilhar e depois em "Adicionar à Tela de Início". Ao abrir pelo ícone, digite o seu código uma vez.'
          : 'No menu do navegador, toque em "Instalar app" ou "Adicionar à tela inicial".'
      }</p></div>`}
      <button class="botao leve largo" id="copiar">Copiar meu link de acesso</button>
      <button class="botao perigo largo" id="sair">Sair deste aparelho</button>`)
    folha.querySelector<HTMLButtonElement>('#copiar')!.onclick = () => copiarLink(codigo)
    folha.querySelector<HTMLElement>('.tema')!.onchange = (ev) => {
      const tema = (ev.target as HTMLInputElement).value
      if (tema) {
        document.documentElement.dataset.tema = tema
        localStorage.setItem('tema', tema)
      } else {
        delete document.documentElement.dataset.tema // segue o aparelho
        localStorage.removeItem('tema')
      }
      pintarBarra()
    }
    const instalar = folha.querySelector<HTMLButtonElement>('#instalar')
    if (instalar)
      instalar.onclick = () => {
        void convite?.prompt()
        convite = undefined // o navegador só aceita usar o convite uma vez
        fechar()
      }
    folha.querySelector<HTMLButtonElement>('#sair')!.onclick = () => {
      localStorage.removeItem('codigo')
      location.reload()
    }
  },
  baixar: (d) => {
    const c = estado!.contas.find((x) => x.id === d.id)!
    const valor = reais(c.partes.find((p) => p.pessoa === d.pessoa)!.valor)
    confirmar(
      'Confirmar pagamento',
      `<p>${nome(d.pessoa!)} já pagou <b class="num">${valor}</b> para ${nome(c.pagador)} pela conta ${h(c.descricao)}?</p><p class="suave">Se marcar errado, abra a conta e desmarque.</p>`,
      'Sim, já pagou',
      () => fazer('marcar_parte', { p_conta: c.id, p_pessoa: d.pessoa, p_pago: true }, 'Pagamento marcado.'),
    )
  },
  pagar: (d) => {
    const versao = estado!.versao
    const x = { de: d.de!, para: d.para!, valor: Number(d.valor) }
    confirmar('Confirmar pagamento', `<p>${nome(x.de)} já pagou <b class="num">${reais(x.valor)}</b> para ${nome(x.para)}?</p>`, 'Sim, já pagou', () =>
      fazer('registrar_pagamentos', { p_versao: versao, p_pagamentos: [x], p_tudo: false }, 'Pagamento registrado.'),
    )
  },
  'acertar-meu': () => {
    const versao = estado!.versao
    const pix = acertar(estado!.pessoas).filter((x) => x.de === estado!.eu || x.para === estado!.eu)
    confirmar(
      'Acertar tudo que é meu',
      `<p>Confirme só se estes pagamentos já foram feitos:</p>${listaPix(pix)}<p class="suave">Seu saldo fica zerado. Dá para desfazer depois.</p>`,
      'Sim, já foram feitos',
      () => fazer('registrar_pagamentos', { p_versao: versao, p_pagamentos: pix, p_tudo: false }, 'Pagamentos registrados.'),
    )
  },
  'acertar-tudo': () => {
    const versao = estado!.versao
    const pix = acertar(estado!.pessoas)
    confirmar(
      'Acertar tudo',
      pix.length
        ? `<p>Confirme só se todos estes pagamentos já foram feitos:</p>${listaPix(pix)}<p class="suave">Todas as contas abertas ficam quitadas. Dá para desfazer depois.</p>`
        : '<p>Todas as contas abertas ficam quitadas, sem nenhum Pix. Dá para desfazer depois.</p>',
      'Quitar tudo',
      () => fazer('registrar_pagamentos', { p_versao: versao, p_pagamentos: pix, p_tudo: true }, 'Tudo acertado.'),
    )
  },
  'desfazer-pagamento': (d) =>
    confirmar('Desfazer pagamento?', '<p>O valor volta a contar como dívida em aberto.</p>', 'Desfazer', () => fazer('desfazer_pagamento', { p_id: d.id })),
  'desfazer-acerto': (d) =>
    confirmar('Desfazer acerto geral?', '<p>As contas quitadas por ele voltam a ficar abertas.</p>', 'Desfazer', () => fazer('desfazer_acerto', { p_acerto: d.id })),
}

// O evento toggle não sobe na árvore, por isso a captura.
app.addEventListener(
  'toggle',
  (ev) => {
    const d = ev.target as HTMLDetailsElement
    if (d.isConnected && d.dataset.conta) expandidas[d.open ? 'add' : 'delete'](d.dataset.conta)
  },
  true,
)

document.addEventListener('click', (ev) => {
  const b = (ev.target as Element).closest<HTMLElement>('[data-acao]')
  if (b) acoes[b.dataset.acao!](b.dataset)
})
addEventListener('hashchange', () => location.reload())

if (codigo) {
  localStorage.setItem('codigo', codigo)
  // Tira o código do endereço, para ninguém compartilhar o próprio acesso sem querer.
  history.replaceState(null, '', location.pathname)
  app.innerHTML = '<main><p>Carregando…</p></main>'
  void iniciar()
} else entrada()

async function iniciar() {
  await atualizar()
  while (!estado) {
    if (!localStorage.getItem('codigo')) return // código recusado: a tela de entrada já está aberta
    await new Promise((ok) => setTimeout(ok, 3000))
    await atualizar()
  }
  ouvir((estado as Estado).canal, () => estado && atualizar(), (ok) => {
    conectado = ok
    if (estado) desenhar()
  })
  // Rede de segurança: celulares suspendem a conexão com a tela apagada.
  document.addEventListener('visibilitychange', () => estado && document.visibilityState === 'visible' && atualizar())
  setInterval(() => estado && document.visibilityState === 'visible' && atualizar(), 30000)
}
