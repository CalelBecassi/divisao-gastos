-- Um Pix do Acerto já considera todas as contas que existiam quando foi feito. Marcar também a parte
-- da conta descontaria a mesma dívida duas vezes. Contas lançadas depois do Pix continuam livres.
create function interno.no_acerto(p_grupo uuid, p_devedor uuid, p_conta_criada timestamptz) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1 from interno.transferencias t
    where t.grupo_id = p_grupo and t.acerto_id is null
      and p_devedor in (t.de_id, t.para_id) and t.feita_em > p_conta_criada)
$$;

-- Pagar uma conta direto também pode zerar o grupo: aí os Pix do Acerto e o resto em aberto são quitados juntos.
create function interno.fechar_acerto(p_grupo uuid) returns void
language plpgsql set search_path = '' as $$
declare a uuid := gen_random_uuid();
begin
  if not exists (select 1 from interno.transferencias where grupo_id = p_grupo and acerto_id is null)
     or exists (select 1 from interno.saldos(p_grupo) where saldo <> 0) then return; end if;
  update interno.partes x set pago_em = now(), acerto_id = a
    from interno.contas c
    where c.id = x.conta_id and c.grupo_id = p_grupo and x.pago_em is null and x.pessoa_id <> c.pagador_id;
  update interno.transferencias set acerto_id = a where grupo_id = p_grupo and acerto_id is null;
end $$;

revoke all on function interno.no_acerto(uuid, uuid, timestamptz) from public, anon, authenticated;
revoke all on function interno.fechar_acerto(uuid) from public, anon, authenticated;

create or replace function public.estado(p_codigo text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare eu interno.pessoas := interno.quem(p_codigo); g interno.grupos;
begin
  select * into g from interno.grupos where id = eu.grupo_id;
  return jsonb_build_object(
    'nome', g.nome, 'versao', g.versao, 'canal', g.codigo, 'eu', eu.id, 'admin', eu.admin,
    'pessoas', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'nome', p.nome, 'saldo', s.saldo)
        || case when eu.admin then jsonb_build_object('codigo', p.codigo) else '{}' end order by p.criada_em, p.id)
      from interno.pessoas p join interno.saldos(g.id) s on s.pessoa_id = p.id), '[]'),
    'contas', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'descricao', c.descricao, 'data', c.data, 'pagador', c.pagador_id, 'total', c.total,
        'partes', (select jsonb_agg(jsonb_build_object(
            'pessoa', x.pessoa_id, 'valor', x.valor, 'proprio', x.proprio, 'rateia', x.rateia,
            'pago', x.pago_em is not null, 'acerto', x.acerto_id,
            'no_acerto', x.pago_em is null and interno.no_acerto(g.id, x.pessoa_id, c.criada_em)) order by p.criada_em, p.id)
          from interno.partes x join interno.pessoas p on p.id = x.pessoa_id where x.conta_id = c.id)
        ) order by c.data desc, c.criada_em desc)
      from interno.contas c where c.grupo_id = g.id), '[]'),
    'transferencias', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'de', t.de_id, 'para', t.para_id, 'valor', t.valor,
        'acerto', t.acerto_id, 'em_bloco', t.em_bloco, 'feita_em', t.feita_em) order by t.feita_em desc)
      from interno.transferencias t where t.grupo_id = g.id), '[]'));
end $$;

create or replace function public.marcar_parte(p_codigo text, p_conta uuid, p_pessoa uuid, p_pago boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare eu interno.pessoas := interno.entrar(p_codigo);
begin
  if not eu.admin and p_pessoa is distinct from eu.id
     and not exists (select 1 from interno.contas where id = p_conta and pagador_id = eu.id) then
    raise exception 'Você só pode marcar a sua parte ou as partes das contas que você pagou.';
  end if;
  if not p_pago and p_pessoa is not null and exists (
    select 1 from interno.partes where conta_id = p_conta and pessoa_id = p_pessoa and acerto_id is not null) then
    raise exception 'Essa parte foi quitada no acerto geral. Desfaça o acerto na aba Acerto.';
  end if;
  if p_pago and exists (
    select 1 from interno.partes x join interno.contas c on c.id = x.conta_id
    where c.id = p_conta and c.grupo_id = eu.grupo_id and x.pessoa_id <> c.pagador_id and x.pago_em is null
      and (p_pessoa is null or x.pessoa_id = p_pessoa)
      and interno.no_acerto(eu.grupo_id, x.pessoa_id, c.criada_em)) then
    raise exception 'Essa dívida já entrou num Pix registrado no Acerto. O que faltar, resolva pela aba Acerto.';
  end if;
  update interno.partes x set pago_em = case when p_pago then coalesce(x.pago_em, now()) end
    from interno.contas c
    where c.id = x.conta_id and c.grupo_id = eu.grupo_id and c.id = p_conta
      and (p_pessoa is null or x.pessoa_id = p_pessoa)
      and x.pessoa_id <> c.pagador_id and x.acerto_id is null;
  if p_pago then perform interno.fechar_acerto(eu.grupo_id); end if;
  return interno.concluir(eu);
end $$;
