-- Cada pessoa entra com o próprio código. O código do grupo deixa de dar acesso
-- e serve só como nome do canal de tempo real.
-- Quem não é admin só mexe no que é seu: contas que pagou, a própria parte e Pix que fez ou recebeu.
create function interno.gerar_codigo() returns text
language sql volatile set search_path = '' as $$
  -- 8 letras de um alfabeto de 32, sem 0/O e 1/I. Os bytes 6 e 8 do uuid não são aleatórios.
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', get_byte(b, i) % 32 + 1, 1), '')
  from (select uuid_send(gen_random_uuid()) b) x, unnest(array[0,1,2,3,4,5,10,11]) i
$$;

alter table interno.pessoas
  add column codigo text not null unique default interno.gerar_codigo(),
  add column admin boolean not null default false;

create function interno.quem(p_codigo text) returns interno.pessoas
language plpgsql stable set search_path = '' as $$
declare p interno.pessoas;
begin
  select * into p from interno.pessoas where codigo = upper(regexp_replace(p_codigo, '[^A-Za-z0-9]', '', 'g'));
  if p.id is null then raise exception 'Código inválido.'; end if;
  return p;
end $$;

-- Identifica a pessoa e trava o grupo: duas alterações simultâneas entram em fila.
create function interno.entrar(p_codigo text) returns interno.pessoas
language plpgsql set search_path = '' as $$
declare p interno.pessoas := interno.quem(p_codigo);
begin
  perform 1 from interno.grupos where id = p.grupo_id for update;
  return p;
end $$;

create function interno.so_admin(p interno.pessoas) returns void
language plpgsql set search_path = '' as $$
begin
  if not p.admin then raise exception 'Só quem organiza o grupo pode fazer isso.'; end if;
end $$;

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
            'pago', x.pago_em is not null, 'acerto', x.acerto_id) order by p.criada_em, p.id)
          from interno.partes x join interno.pessoas p on p.id = x.pessoa_id where x.conta_id = c.id)
        ) order by c.data desc, c.criada_em desc)
      from interno.contas c where c.grupo_id = g.id), '[]'),
    'transferencias', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'de', t.de_id, 'para', t.para_id, 'valor', t.valor,
        'acerto', t.acerto_id, 'em_bloco', t.em_bloco, 'feita_em', t.feita_em) order by t.feita_em desc)
      from interno.transferencias t where t.grupo_id = g.id), '[]'));
end $$;

drop function interno.concluir(uuid);
create function interno.concluir(eu interno.pessoas) returns jsonb
language plpgsql set search_path = '' as $$
declare c text; v bigint;
begin
  update interno.grupos set versao = versao + 1 where id = eu.grupo_id returning codigo, versao into c, v;
  perform realtime.send(jsonb_build_object('versao', v), 'mudou', 'grupo:' || c, false);
  return public.estado(eu.codigo);
end $$;

create or replace function public.salvar_pessoa(p_codigo text, p_id uuid, p_nome text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare eu interno.pessoas := interno.entrar(p_codigo); g uuid := eu.grupo_id;
begin
  perform interno.so_admin(eu);
  if exists (select 1 from interno.pessoas where grupo_id = g and id <> p_id
             and lower(btrim(nome)) = lower(btrim(p_nome))) then
    raise exception 'Já existe alguém com esse nome no grupo.';
  end if;
  if exists (select 1 from interno.pessoas where id = p_id) then
    update interno.pessoas set nome = btrim(p_nome) where id = p_id and grupo_id = g;
  else
    if (select count(*) from interno.pessoas where grupo_id = g) >= 40 then
      raise exception 'O grupo chegou ao limite de 40 pessoas.';
    end if;
    insert into interno.pessoas (id, grupo_id, nome) values (p_id, g, btrim(p_nome));
  end if;
  return interno.concluir(eu);
end $$;

create or replace function public.remover_pessoa(p_codigo text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare eu interno.pessoas := interno.entrar(p_codigo);
begin
  perform interno.so_admin(eu);
  if exists (select 1 from interno.pessoas where id = p_id and admin) then
    raise exception 'Quem organiza o grupo não pode ser removido.';
  end if;
  if exists (select 1 from interno.contas where pagador_id = p_id)
     or exists (select 1 from interno.partes where pessoa_id = p_id)
     or exists (select 1 from interno.transferencias where de_id = p_id or para_id = p_id) then
    raise exception 'Essa pessoa já está em alguma conta ou pagamento e não pode ser removida.';
  end if;
  delete from interno.pessoas where id = p_id and grupo_id = eu.grupo_id;
  return interno.concluir(eu);
end $$;

create function public.trocar_codigo(p_codigo text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare eu interno.pessoas := interno.entrar(p_codigo);
begin
  perform interno.so_admin(eu);
  if p_id = eu.id then raise exception 'Não dá para trocar o próprio código por aqui.'; end if;
  update interno.pessoas set codigo = interno.gerar_codigo() where id = p_id and grupo_id = eu.grupo_id;
  return interno.concluir(eu);
end $$;

-- O id vem do navegador, então repetir o envio não duplica a conta.
create or replace function public.salvar_conta(
  p_codigo text, p_id uuid, p_descricao text, p_data date, p_pagador uuid, p_total bigint, p_partes jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  eu interno.pessoas := interno.entrar(p_codigo);
  g uuid := eu.grupo_id;
  atual interno.contas;
  muda boolean;
begin
  if coalesce(jsonb_typeof(p_partes), '') <> 'array' or jsonb_array_length(p_partes) = 0 then
    raise exception 'Escolha quem participa da conta.';
  end if;
  if (select sum((x->>'valor')::bigint) from jsonb_array_elements(p_partes) x) is distinct from p_total then
    raise exception 'A soma das partes não bate com o total.';
  end if;
  if exists (
    select 1 from (select p_pagador as id union all select (x->>'pessoa')::uuid from jsonb_array_elements(p_partes) x) q
    where not exists (select 1 from interno.pessoas p where p.id = q.id and p.grupo_id = g)
  ) then raise exception 'Alguém dessa conta não faz mais parte do grupo.'; end if;

  select * into atual from interno.contas where id = p_id;
  if atual.id is not null and atual.grupo_id <> g then raise exception 'Conta não encontrada.'; end if;
  if not eu.admin and (p_pagador <> eu.id or atual.pagador_id <> eu.id) then
    raise exception 'Você só pode lançar e alterar contas que você pagou.';
  end if;

  if atual.id is null then
    insert into interno.contas (id, grupo_id, descricao, data, pagador_id, total)
      values (p_id, g, btrim(p_descricao), p_data, p_pagador, p_total);
    muda := true;
  else
    muda := atual.pagador_id <> p_pagador or atual.total <> p_total
      or (select count(*) from interno.partes where conta_id = p_id) <> jsonb_array_length(p_partes)
      or exists (
        select 1 from jsonb_array_elements(p_partes) x
        left join interno.partes a on a.conta_id = p_id and a.pessoa_id = (x->>'pessoa')::uuid
        where a.pessoa_id is null or a.valor <> (x->>'valor')::bigint
          or a.proprio <> (x->>'proprio')::bigint or a.rateia <> (x->>'rateia')::boolean);
    if muda and exists (select 1 from interno.partes where conta_id = p_id and pago_em is not null) then
      raise exception 'Alguém já pagou a parte dessa conta. Desfaça o pagamento antes de mudar valores.';
    end if;
    update interno.contas set descricao = btrim(p_descricao), data = p_data, pagador_id = p_pagador, total = p_total
      where id = p_id;
  end if;

  if muda then
    delete from interno.partes where conta_id = p_id;
    insert into interno.partes (conta_id, pessoa_id, valor, proprio, rateia)
      select p_id, (x->>'pessoa')::uuid, (x->>'valor')::bigint, (x->>'proprio')::bigint, (x->>'rateia')::boolean
      from jsonb_array_elements(p_partes) x;
  end if;
  return interno.concluir(eu);
end $$;

create or replace function public.excluir_conta(p_codigo text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare eu interno.pessoas := interno.entrar(p_codigo);
begin
  if not eu.admin and exists (select 1 from interno.contas where id = p_id and pagador_id <> eu.id) then
    raise exception 'Você só pode excluir contas que você pagou.';
  end if;
  if exists (select 1 from interno.partes where conta_id = p_id and pago_em is not null) then
    raise exception 'Alguém já pagou a parte dessa conta. Desfaça o pagamento antes de excluir.';
  end if;
  delete from interno.contas where id = p_id and grupo_id = eu.grupo_id;
  return interno.concluir(eu);
end $$;

-- p_pessoa nulo = todos os participantes da conta. Quem pagou a conta confirma o que recebeu.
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
  update interno.partes x set pago_em = case when p_pago then coalesce(x.pago_em, now()) end
    from interno.contas c
    where c.id = x.conta_id and c.grupo_id = eu.grupo_id and c.id = p_conta
      and (p_pessoa is null or x.pessoa_id = p_pessoa)
      and x.pessoa_id <> c.pagador_id and x.acerto_id is null;
  return interno.concluir(eu);
end $$;

-- p_versao garante que os valores que a pessoa viu ainda são os atuais.
-- Quando todos os saldos zeram, as partes abertas são quitadas juntas.
create or replace function public.registrar_pagamentos(p_codigo text, p_versao bigint, p_pagamentos jsonb, p_tudo boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare eu interno.pessoas := interno.entrar(p_codigo); g uuid := eu.grupo_id; a uuid := gen_random_uuid();
begin
  if not eu.admin and exists (
    select 1 from jsonb_array_elements(p_pagamentos) x
    where eu.id not in ((x->>'de')::uuid, (x->>'para')::uuid)) then
    raise exception 'Você só pode registrar pagamentos que você fez ou recebeu.';
  end if;
  if (select versao from interno.grupos where id = g) <> p_versao then
    raise exception 'Os saldos acabaram de mudar. Confira os valores e tente de novo.';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_pagamentos) x
    where not exists (select 1 from interno.pessoas where id = (x->>'de')::uuid and grupo_id = g)
       or not exists (select 1 from interno.pessoas where id = (x->>'para')::uuid and grupo_id = g)
  ) then raise exception 'Pessoa não encontrada no grupo.'; end if;
  insert into interno.transferencias (grupo_id, de_id, para_id, valor, em_bloco)
    select g, (x->>'de')::uuid, (x->>'para')::uuid, (x->>'valor')::bigint, p_tudo
    from jsonb_array_elements(p_pagamentos) x;
  if not exists (select 1 from interno.saldos(g) where saldo <> 0) then
    update interno.partes x set pago_em = now(), acerto_id = a
      from interno.contas c
      where c.id = x.conta_id and c.grupo_id = g and x.pago_em is null and x.pessoa_id <> c.pagador_id;
    update interno.transferencias set acerto_id = a where grupo_id = g and acerto_id is null;
  elsif p_tudo then
    raise exception 'O acerto não zerou os saldos. Atualize a página e tente de novo.';
  end if;
  return interno.concluir(eu);
end $$;

create or replace function public.desfazer_pagamento(p_codigo text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare eu interno.pessoas := interno.entrar(p_codigo);
begin
  if not eu.admin and exists (select 1 from interno.transferencias where id = p_id and eu.id not in (de_id, para_id)) then
    raise exception 'Você só pode desfazer pagamentos que você fez ou recebeu.';
  end if;
  delete from interno.transferencias where id = p_id and grupo_id = eu.grupo_id and acerto_id is null;
  return interno.concluir(eu);
end $$;

-- Reabre as partes. Pix registrados um a um continuam registrados.
create or replace function public.desfazer_acerto(p_codigo text, p_acerto uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare eu interno.pessoas := interno.entrar(p_codigo); g uuid := eu.grupo_id;
begin
  -- Sem ser admin, só reabre quem fez ou recebeu um Pix do acerto, e nunca um acerto que apagaria Pix de outros.
  if not eu.admin and (
    not exists (select 1 from interno.transferencias where grupo_id = g and acerto_id = p_acerto and eu.id in (de_id, para_id))
    or exists (select 1 from interno.transferencias where grupo_id = g and acerto_id = p_acerto and em_bloco
               and eu.id not in (de_id, para_id))) then
    raise exception 'Peça para quem organiza o grupo desfazer esse acerto.';
  end if;
  update interno.partes x set pago_em = null, acerto_id = null
    from interno.contas c where c.id = x.conta_id and c.grupo_id = g and x.acerto_id = p_acerto;
  delete from interno.transferencias where grupo_id = g and acerto_id = p_acerto and em_bloco;
  update interno.transferencias set acerto_id = null where grupo_id = g and acerto_id = p_acerto;
  return interno.concluir(eu);
end $$;

drop function interno.travar(text);

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'interno' or (n.nspname = 'public' and p.proname = 'trocar_codigo')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  grant execute on function public.trocar_codigo(text, uuid) to anon;
end $$;
