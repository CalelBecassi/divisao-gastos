import './estilo.css'
import { acertar, dividir, reais, type Entrada, type Pagamento } from './calculo'
import { chamar, ouvir, ErroDeRede, type Conta, type Estado } from './dados'

const app = document.querySelector<HTMLDivElement>('#app')!
const folha = document.querySelector<HTMLDialogElement>('#folha')!
const aviso = document.querySelector<HTMLDivElement>('#aviso')!

const codigo = location.hash.slice(1)
const chaveEu = `eu:${codigo}`
let estado: Estado | undefined
let aba: 'acerto' | 'contas' | 'pessoas' = 'acerto'
let conectado = true
/** Redesenha a folha aberta quando os dados mudam. Formulários não usam, para não perder o que foi digitado. */
let redesenharFolha: (() => void) | undefined

const h = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const nome = (id: string) => h(estado!.pessoas.find((p) => p.id === id)?.nome ?? '?')
const eu = () => estado!.pessoas.find((p) => p.id === localStorage.getItem(chaveEu))
const dia = (iso: string) => iso.split('-').reverse().slice(0, 2).join('/')
const hoje = () => new Date().toLocaleDateString('sv')
const ehParte = (c: Conta, p: { pessoa: string }) => p.pessoa !== c.pagador
const abertas = (c: Conta) => c.partes.filter((p) => ehParte(c, p) && !p.pago && p.valor > 0)

function avisar(texto: string) {
  aviso.textContent = texto
  aviso.hidePopover()
  aviso.showPopover() // fica acima da folha aberta
  clearTimeout(Number(aviso.dataset.t))
  aviso.dataset.t = String(setTimeout(() => aviso.hidePopover(), 5000))
}

function receber(novo: Estado) {
  // Respostas podem chegar fora de ordem.
  if (estado && novo.versao < estado.versao) return
  estado = novo
  desenhar()
  redesenharFolha?.()
}

async function atualizar() {
  try {
    receber(await chamar('estado', codigo))
  } catch (e) {
    if (!estado) telaDeErro(e as Error)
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

function telaDeErro(e: Error) {
  const rede = e instanceof ErroDeRede
  app.innerHTML = `<main><div class="vazio"><h1>${rede ? 'Sem conexão' : 'Este link não abre nenhum grupo'}</h1>
    <p>${rede ? h(e.message) : 'Peça o link completo para quem criou o grupo.'}</p>
    ${rede ? '<button class="botao" data-acao="recarregar">Tentar de novo</button>' : ''}</div></main>`
}

// ---------- Tela principal ----------

function desenhar() {
  const e = estado!
  const p = eu()
  const saldo = p?.saldo ?? 0
  const emAberto = e.pessoas.reduce((s, x) => s + Math.max(0, x.saldo), 0)
  document.title = e.nome
  app.innerHTML = `
    <header><div>
      <div class="linha-topo"><h1>${h(e.nome)}</h1>
        ${e.pessoas.length ? `<button class="eu" data-acao="quem-sou">${p ? h(p.nome) : 'Quem é você?'}</button>` : ''}</div>
      ${conectado ? '' : '<p class="sem-sinal">Sem conexão. Os valores podem estar desatualizados.</p>'}
      <div class="resumo">${
        p
          ? `<span>${saldo > 0 ? 'Você tem a receber' : saldo < 0 ? 'Você deve' : 'Você está em dia'}</span><strong class="num">${reais(Math.abs(saldo))}</strong>`
          : `<span>Em aberto no grupo</span><strong class="num">${reais(emAberto)}</strong>`
      }</div>
      <nav>${(['acerto', 'contas', 'pessoas'] as const)
        .map((a) => `<button data-acao="aba" data-id="${a}" ${a === aba ? 'aria-current="page"' : ''}>${a[0].toUpperCase() + a.slice(1)}</button>`)
        .join('')}</nav>
    </div></header>
    <main>${aba === 'acerto' ? abaAcerto(e) : aba === 'contas' ? abaContas(e) : abaPessoas(e)}</main>
    ${aba !== 'pessoas' && e.pessoas.length > 1 ? '<button class="botao nova" data-acao="nova-conta">Nova conta</button>' : ''}`
}

function abaAcerto(e: Estado) {
  if (e.pessoas.length < 2)
    return `<div class="vazio"><h2>Comece pelo grupo</h2><p>Cadastre quem vai na viagem para lançar a primeira conta.</p>
      <button class="botao" data-acao="aba" data-id="pessoas">Cadastrar pessoas</button></div>`
  const pix = acertar(e.pessoas)
  const temAberto = e.contas.some((c) => abertas(c).length)
  const euId = eu()?.id
  const meus = pix.filter((x) => x.de === euId || x.para === euId)
  const ordenados = [...meus, ...pix.filter((x) => !meus.includes(x))]

  const quemPaga = pix.length
    ? `<section><h2>Quem paga quem</h2><ul class="lista">${ordenados
        .map(
          (x) => `<li class="item"><span><b>${nome(x.de)}</b> paga <b>${nome(x.para)}</b><br><span class="num">${reais(x.valor)}</span></span>
          <button class="botao leve curto" data-acao="pagar" data-de="${x.de}" data-para="${x.para}" data-valor="${x.valor}">Marcar pago</button></li>`,
        )
        .join('')}</ul>
        <p class="suave nota">Já juntei todas as contas em aberto no menor número de Pix. Pagou só uma conta específica? Marque dentro dela, na aba Contas, e não aqui.</p></section>
        <button class="botao largo" data-acao="acertar-tudo">Acertar tudo que está aberto</button>`
    : temAberto
      ? `<div class="vazio"><h2>As dívidas se anulam</h2><p>Ninguém precisa fazer Pix. Falta só dar baixa nas contas abertas.</p>
         <button class="botao" data-acao="acertar-tudo">Dar baixa em tudo</button></div>`
      : `<div class="vazio"><h2>${e.contas.length ? 'Tudo acertado' : 'Nenhuma conta ainda'}</h2>
         <p>${e.contas.length ? 'Ninguém deve nada no momento.' : 'Lance a primeira conta e os saldos aparecem aqui.'}</p></div>`

  return `${quemPaga}
    <section><h2>Saldo de cada um</h2><ul class="lista">${e.pessoas
      .map((p) => `<li><button class="item" data-acao="ver-pessoa" data-id="${p.id}"><b>${h(p.nome)}</b>${saldoHtml(p.saldo)}</button></li>`)
      .join('')}</ul></section>
    ${historico(e)}`
}

const saldoHtml = (s: number) =>
  s === 0
    ? '<span class="suave">em dia</span>'
    : `<span class="num ${s > 0 ? 'recebe' : 'deve'}">${reais(Math.abs(s))}<span class="suave">${s > 0 ? 'a receber' : 'a pagar'}</span></span>`

function historico(e: Estado) {
  const soltas = e.transferencias.filter((t) => !t.acerto)
  const acertos = new Set([
    ...e.transferencias.flatMap((t) => t.acerto ?? []),
    ...e.contas.flatMap((c) => c.partes.flatMap((p) => p.acerto ?? [])),
  ])
  if (!soltas.length && !acertos.size) return ''
  const linha = (t: Pagamento) => `${nome(t.de)} pagou ${nome(t.para)} <span class="num">${reais(t.valor)}</span>`
  return `<section><h2>Pagamentos feitos</h2><ul class="lista">
    ${soltas.map((t) => `<li class="item"><span>${linha(t)}</span><button class="botao leve curto" data-acao="desfazer-pagamento" data-id="${t.id}">Desfazer</button></li>`).join('')}
    ${[...acertos]
      .map((a) => {
        const ts = e.transferencias.filter((t) => t.acerto === a)
        return `<li class="item"><span><b>Acerto geral</b><br>${ts.map(linha).join('<br>') || 'As dívidas se anularam, sem Pix.'}</span>
          <button class="botao leve curto" data-acao="desfazer-acerto" data-id="${a}">Desfazer</button></li>`
      })
      .join('')}</ul></section>`
}

function abaContas(e: Estado) {
  if (!e.contas.length)
    return '<div class="vazio"><h2>Nenhuma conta ainda</h2><p>Pagou o mercado, o bar ou a gasolina? Lance aqui e escolha quem divide.</p></div>'
  const total = e.contas.reduce((s, c) => s + c.total, 0)
  return `<section><h2>Total gasto: <span class="num">${reais(total)}</span></h2><ul class="lista">${e.contas
    .map((c) => {
      const n = abertas(c).length
      return `<li><button class="item" data-acao="ver-conta" data-id="${c.id}">
        <span><b>${h(c.descricao)}</b><br><span class="suave">${dia(c.data)}, ${nome(c.pagador)} pagou</span></span>
        <span class="num">${reais(c.total)}<span class="suave">${n ? `${n} em aberto` : 'quitada'}</span></span></button></li>`
    })
    .join('')}</ul></section>`
}

function abaPessoas(e: Estado) {
  return `<section><h2>Quem está no grupo</h2>
    ${e.pessoas.length ? `<ul class="lista">${e.pessoas
      .map((p) => `<li class="item"><b>${h(p.nome)}</b><button class="botao leve curto" data-acao="editar-pessoa" data-id="${p.id}">Editar</button></li>`)
      .join('')}</ul>` : '<p class="suave">Ninguém cadastrado ainda.</p>'}</section>
    <button class="botao largo" data-acao="nova-pessoa">Adicionar pessoa</button>
    <button class="botao leve largo" data-acao="copiar-link">Copiar link do grupo</button>
    <p class="suave">Quem tem o link vê e altera tudo. Mande só para quem vai na viagem.</p>`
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
  const pagas = c.partes.some((p) => ehParte(c, p) && p.pago)
  abrir(
    h(c.descricao),
    `<p>${nome(c.pagador)} pagou <b class="num">${reais(c.total)}</b> em ${dia(c.data)}.</p>
    <ul class="lista">${c.partes
      .map((p) => {
        const detalhe = p.proprio && p.rateia ? `<br><span class="suave">${reais(p.valor - p.proprio)} dividido + ${reais(p.proprio)} individual</span>` : ''
        const nomeValor = `<span class="nome">${nome(p.pessoa)}${detalhe}</span><span class="num">${reais(p.valor)}</span>`
        return ehParte(c, p)
          ? `<li class="item"><label class="marca" style="flex:1"><input type="checkbox" data-parte="${p.pessoa}" ${p.pago ? 'checked' : ''}>${nomeValor}</label></li>`
          : `<li class="item"><span class="nome">${nome(p.pessoa)}${detalhe || '<br><span class="suave">pagou a conta</span>'}</span><span class="num">${reais(p.valor)}</span></li>`
      })
      .join('')}</ul>
    <p class="suave">Marque quem já devolveu a parte para ${nome(c.pagador)}. O saldo de todos muda na hora.</p>
    ${abertas(c).length > 1 ? '<button class="botao largo" id="todos">Marcar todos como pagos</button>' : ''}
    <div class="acoes"><button class="botao leve" id="editar">Editar</button><button class="botao perigo" id="excluir">Excluir</button></div>
    ${pagas ? '<p class="suave">Para mudar valores ou excluir, desfaça antes os pagamentos marcados.</p>' : ''}`,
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
    p ? 'Editar pessoa' : 'Adicionar pessoa',
    `<form class="folha" style="padding:0"><label class="campo">Nome<input name="nome" maxlength="40" required autocomplete="off" value="${h(p?.nome ?? '')}"></label>
    <p class="erro" role="alert"></p>
    <button class="botao largo">Salvar</button>
    ${p ? '<button type="button" class="botao perigo largo" id="remover">Remover do grupo</button>' : ''}</form>`,
  )
  const form = folha.querySelector('form')!
  const campo = form.elements.namedItem('nome') as HTMLInputElement
  campo.focus()
  form.onsubmit = async (ev) => {
    ev.preventDefault()
    if (!campo.value.trim()) return
    const erro = await enviar('salvar_pessoa', { p_id: novoId, p_nome: campo.value })
    if (erro) form.querySelector('.erro')!.textContent = erro
    else if (p) fechar()
    else formPessoa() // cadastrar várias em sequência
  }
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
  const pagador = c?.pagador ?? eu()?.id ?? ''
  abrir(
    c ? 'Editar conta' : 'Nova conta',
    `<form class="folha" style="padding:0" novalidate>
      <label class="campo">Valor total (R$)<input class="total num" name="total" inputmode="numeric" autocomplete="off" placeholder="0,00" value="${mostrar(c?.total ?? 0)}"></label>
      <label class="campo">O que foi<input name="descricao" maxlength="80" autocomplete="off" placeholder="Mercado, bar, gasolina" value="${h(c?.descricao ?? '')}"></label>
      <div class="dupla">
        <label class="campo">Quem pagou<select name="pagador"><option value="">Escolha</option>${e.pessoas
          .map((p) => `<option value="${p.id}" ${p.id === pagador ? 'selected' : ''}>${h(p.nome)}</option>`)
          .join('')}</select></label>
        <label class="campo">Data<input name="data" type="date" value="${c?.data ?? hoje()}"></label>
      </div>
      <div><h2>Quem participa</h2>
        <p class="suave" style="margin:4px 0 8px">Em "Individual" vai o que a pessoa consumiu sozinha, como as bebidas. O resto é dividido por igual.</p>
        <ul class="lista">${e.pessoas
          .map((p) => {
            const x = c?.partes.find((y) => y.pessoa === p.id)
            const dentro = !c || !!x
            return `<li class="pessoa" data-pessoa="${p.id}">
              <label class="marca"><input type="checkbox" name="dentro" ${dentro ? 'checked' : ''}><span class="nome">${h(p.nome)}</span><b class="num valor"></b></label>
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
  const problema = (r: ReturnType<typeof calcular>) =>
    r.erro ??
    (!campo('descricao').value.trim() ? 'Diga o que foi essa conta.' : !campo('pagador').value ? 'Escolha quem pagou.' : !campo('data').value ? 'Informe a data.' : '')

  const pintar = () => {
    const r = calcular()
    for (const li of linhas) {
      const dentro = de(li, 'dentro').checked
      li.classList.toggle('dentro', dentro)
      li.querySelector<HTMLElement>('.extra')!.hidden = !dentro
      li.querySelector<HTMLElement>('.extra')!.style.display = dentro ? '' : 'none'
      const parte = r.partes.find((p) => p.pessoa === li.dataset.pessoa)
      li.querySelector('.valor')!.textContent = parte ? reais(parte.valor) : ''
    }
    const n = r.partes.filter((p) => p.rateia).length
    form.querySelector('#conta-resumo')!.textContent = !r.erro && r.comum && n ? `${reais(r.comum)} por igual entre ${n}` : ''
    // Antes de tentar salvar só reclama do que já está errado, não do que falta preencher.
    erroEl.textContent = tentou ? problema(r) : r.comum < 0 && centavos(campo('total')) ? r.erro! : ''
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
    const erro = await enviar('salvar_conta', {
      p_id: id,
      p_descricao: campo('descricao').value,
      p_data: campo('data').value,
      p_pagador: campo('pagador').value,
      p_total: centavos(campo('total')),
      p_partes: r.partes,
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

// ---------- Ações ----------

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
  'quem-sou': () =>
    abrir('Quem é você?', `<ul class="lista">${estado!.pessoas.map((p) => `<li><button class="item" data-acao="sou" data-id="${p.id}"><b>${h(p.nome)}</b></button></li>`).join('')}</ul>
      <p class="suave">Fica salvo só neste aparelho, para mostrar o seu saldo no topo.</p>`),
  sou: (d) => {
    localStorage.setItem(chaveEu, d.id!)
    fechar()
    desenhar()
  },
  'copiar-link': () =>
    navigator.clipboard.writeText(location.href).then(
      () => avisar('Link copiado.'),
      () => avisar('Não deu para copiar. Copie o endereço do navegador.'),
    ),
  pagar: (d) => {
    const versao = estado!.versao
    const x = { de: d.de!, para: d.para!, valor: Number(d.valor) }
    confirmar('Confirmar pagamento', `<p>${nome(x.de)} já pagou <b class="num">${reais(x.valor)}</b> para ${nome(x.para)}?</p>`, 'Sim, já pagou', () =>
      fazer('registrar_pagamentos', { p_versao: versao, p_pagamentos: [x], p_tudo: false }, 'Pagamento registrado.'),
    )
  },
  'acertar-tudo': () => {
    const versao = estado!.versao
    const pix = acertar(estado!.pessoas)
    confirmar(
      'Acertar tudo',
      pix.length
        ? `<p>Confirme só se todos estes pagamentos já foram feitos:</p><ul class="lista">${pix
            .map((x) => `<li class="item"><span>${nome(x.de)} paga ${nome(x.para)}</span><span class="num">${reais(x.valor)}</span></li>`)
            .join('')}</ul><p class="suave">Todas as contas abertas ficam quitadas. Dá para desfazer depois.</p>`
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

document.addEventListener('click', (ev) => {
  const b = (ev.target as Element).closest<HTMLElement>('[data-acao]')
  if (b) acoes[b.dataset.acao!](b.dataset)
})
addEventListener('hashchange', () => location.reload())

if (/^[0-9a-f]{32}$/.test(codigo)) {
  app.innerHTML = '<main><p>Carregando…</p></main>'
  void atualizar()
  ouvir(codigo, atualizar, (ok) => {
    conectado = ok
    if (estado) desenhar()
  })
  // Rede de segurança: celulares suspendem a conexão com a tela apagada.
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && atualizar())
  setInterval(() => document.visibilityState === 'visible' && atualizar(), 30000)
} else telaDeErro(new Error())
