-- Valores sempre em centavos. O navegador nunca acessa as tabelas: só as
-- funções de public, que exigem o código secreto do grupo (vem no link).
create schema interno;
revoke all on schema interno from public;

create table interno.grupos (
  id uuid primary key default gen_random_uuid(),
  codigo text not null unique default replace(gen_random_uuid()::text, '-', ''),
  nome text not null,
  versao bigint not null default 1
);

create table interno.pessoas (
  id uuid primary key,
  grupo_id uuid not null references interno.grupos on delete cascade,
  nome text not null check (length(btrim(nome)) between 1 and 40),
  criada_em timestamptz not null default clock_timestamp()
);
create unique index pessoas_nome on interno.pessoas (grupo_id, lower(btrim(nome)));

create table interno.contas (
  id uuid primary key,
  grupo_id uuid not null references interno.grupos on delete cascade,
  descricao text not null check (length(btrim(descricao)) between 1 and 80),
  data date not null,
  pagador_id uuid not null references interno.pessoas,
  total bigint not null check (total between 1 and 100000000),
  criada_em timestamptz not null default clock_timestamp()
);
create index contas_grupo on interno.contas (grupo_id);
create index contas_pagador on interno.contas (pagador_id);

-- valor = proprio + cota da parte comum (só de quem tem rateia = true).
create table interno.partes (
  conta_id uuid not null references interno.contas on delete cascade,
  pessoa_id uuid not null references interno.pessoas,
  valor bigint not null check (valor >= 0),
  proprio bigint not null check (proprio >= 0),
  rateia boolean not null,
  pago_em timestamptz,
  acerto_id uuid,
  primary key (conta_id, pessoa_id),
  check (proprio <= valor)
);
create index partes_pessoa on interno.partes (pessoa_id);

-- Pix feitos pelo acerto geral. acerto_id nulo = ainda conta no saldo.
create table interno.transferencias (
  id uuid primary key default gen_random_uuid(),
  grupo_id uuid not null references interno.grupos on delete cascade,
  de_id uuid not null references interno.pessoas,
  para_id uuid not null references interno.pessoas,
  valor bigint not null check (valor > 0),
  em_bloco boolean not null,
  acerto_id uuid,
  feita_em timestamptz not null default clock_timestamp(),
  check (de_id <> para_id)
);
create index transferencias_grupo on interno.transferencias (grupo_id);
create index transferencias_de on interno.transferencias (de_id);
create index transferencias_para on interno.transferencias (para_id);

alter table interno.grupos enable row level security;
alter table interno.pessoas enable row level security;
alter table interno.contas enable row level security;
alter table interno.partes enable row level security;
alter table interno.transferencias enable row level security;

-- Trava o grupo: duas alterações simultâneas entram em fila.
create function interno.travar(p_codigo text) returns uuid
language plpgsql set search_path = '' as $$
declare g uuid;
begin
  select id into g from interno.grupos where codigo = p_codigo for update;
  if g is null then raise exception 'Link inválido.'; end if;
  return g;
end $$;

create function interno.saldos(p_grupo uuid) returns table (pessoa_id uuid, saldo bigint)
language sql stable set search_path = '' as $$
  select p.id, coalesce(sum(m.valor), 0)::bigint
  from interno.pessoas p
  left join (
    select c.pagador_id as quem, x.valor
      from interno.partes x join interno.contas c on c.id = x.conta_id
      where c.grupo_id = p_grupo and x.pago_em is null and x.pessoa_id <> c.pagador_id
    union all
    select x.pessoa_id, -x.valor
      from interno.partes x join interno.contas c on c.id = x.conta_id
      where c.grupo_id = p_grupo and x.pago_em is null and x.pessoa_id <> c.pagador_id
    union all
    select de_id, valor from interno.transferencias where grupo_id = p_grupo and acerto_id is null
    union all
    select para_id, -valor from interno.transferencias where grupo_id = p_grupo and acerto_id is null
  ) m on m.quem = p.id
  where p.grupo_id = p_grupo
  group by p.id
$$;

create function public.estado(p_codigo text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare g interno.grupos;
begin
  select * into g from interno.grupos where codigo = p_codigo;
  if g.id is null then raise exception 'Link inválido.'; end if;
  return jsonb_build_object(
    'nome', g.nome,
    'versao', g.versao,
    'pessoas', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'nome', p.nome, 'saldo', s.saldo) order by p.criada_em, p.id)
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
        'acerto', t.acerto_id, 'feita_em', t.feita_em) order by t.feita_em desc)
      from interno.transferencias t where t.grupo_id = g.id), '[]'));
end $$;

-- Sobe a versão e avisa quem está com o app aberto.
create function interno.concluir(p_grupo uuid) returns jsonb
language plpgsql set search_path = '' as $$
declare c text; v bigint;
begin
  update interno.grupos set versao = versao + 1 where id = p_grupo returning codigo, versao into c, v;
  perform realtime.send(jsonb_build_object('versao', v), 'mudou', 'grupo:' || c, false);
  return public.estado(c);
end $$;

create function public.salvar_pessoa(p_codigo text, p_id uuid, p_nome text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare g uuid := interno.travar(p_codigo);
begin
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
  return interno.concluir(g);
end $$;

create function public.remover_pessoa(p_codigo text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare g uuid := interno.travar(p_codigo);
begin
  if exists (select 1 from interno.contas where pagador_id = p_id)
     or exists (select 1 from interno.partes where pessoa_id = p_id)
     or exists (select 1 from interno.transferencias where de_id = p_id or para_id = p_id) then
    raise exception 'Essa pessoa já está em alguma conta ou pagamento e não pode ser removida.';
  end if;
  delete from interno.pessoas where id = p_id and grupo_id = g;
  return interno.concluir(g);
end $$;

-- O id vem do navegador, então repetir o envio não duplica a conta.
create function public.salvar_conta(
  p_codigo text, p_id uuid, p_descricao text, p_data date, p_pagador uuid, p_total bigint, p_partes jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  g uuid := interno.travar(p_codigo);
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
  return interno.concluir(g);
end $$;

create function public.excluir_conta(p_codigo text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare g uuid := interno.travar(p_codigo);
begin
  if exists (select 1 from interno.partes where conta_id = p_id and pago_em is not null) then
    raise exception 'Alguém já pagou a parte dessa conta. Desfaça o pagamento antes de excluir.';
  end if;
  delete from interno.contas where id = p_id and grupo_id = g;
  return interno.concluir(g);
end $$;

-- p_pessoa nulo = todos os participantes da conta.
create function public.marcar_parte(p_codigo text, p_conta uuid, p_pessoa uuid, p_pago boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare g uuid := interno.travar(p_codigo);
begin
  if not p_pago and p_pessoa is not null and exists (
    select 1 from interno.partes where conta_id = p_conta and pessoa_id = p_pessoa and acerto_id is not null) then
    raise exception 'Essa parte foi quitada no acerto geral. Desfaça o acerto na aba Acerto.';
  end if;
  update interno.partes x set pago_em = case when p_pago then coalesce(x.pago_em, now()) end
    from interno.contas c
    where c.id = x.conta_id and c.grupo_id = g and c.id = p_conta
      and (p_pessoa is null or x.pessoa_id = p_pessoa)
      and x.pessoa_id <> c.pagador_id and x.acerto_id is null;
  return interno.concluir(g);
end $$;

-- p_versao garante que os valores que a pessoa viu ainda são os atuais.
-- Quando todos os saldos zeram, as partes abertas são quitadas juntas.
create function public.registrar_pagamentos(p_codigo text, p_versao bigint, p_pagamentos jsonb, p_tudo boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare g uuid := interno.travar(p_codigo); a uuid := gen_random_uuid();
begin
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
  return interno.concluir(g);
end $$;

create function public.desfazer_pagamento(p_codigo text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare g uuid := interno.travar(p_codigo);
begin
  delete from interno.transferencias where id = p_id and grupo_id = g and acerto_id is null;
  return interno.concluir(g);
end $$;

-- Reabre as partes. Pix registrados um a um continuam registrados.
create function public.desfazer_acerto(p_codigo text, p_acerto uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare g uuid := interno.travar(p_codigo);
begin
  update interno.partes x set pago_em = null, acerto_id = null
    from interno.contas c where c.id = x.conta_id and c.grupo_id = g and x.acerto_id = p_acerto;
  delete from interno.transferencias where grupo_id = g and acerto_id = p_acerto and em_bloco;
  update interno.transferencias set acerto_id = null where grupo_id = g and acerto_id = p_acerto;
  return interno.concluir(g);
end $$;

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'interno' or (n.nspname = 'public' and p.proname in (
             'estado','salvar_pessoa','remover_pessoa','salvar_conta','excluir_conta','marcar_parte',
             'registrar_pagamentos','desfazer_pagamento','desfazer_acerto'))
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    if f::text not like 'interno.%' then execute format('grant execute on function %s to anon', f); end if;
  end loop;
end $$;
