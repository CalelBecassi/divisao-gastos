-- Como quem pagou a conta pagou no lugar. No crédito, até quando ela aceita receber dos outros.
-- Contas antigas ficam sem forma, e salvar_conta continua valendo para quem está com o app antigo aberto.
alter table interno.contas
  add column forma text check (forma in ('pix', 'debito', 'credito')),
  add column receber_ate date;

create function public.lancar_conta(
  p_codigo text, p_id uuid, p_descricao text, p_data date, p_pagador uuid, p_total bigint, p_partes jsonb,
  p_forma text, p_receber_ate date
) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_forma is not null and p_forma not in ('pix', 'debito', 'credito') then
    raise exception 'Forma de pagamento inválida.';
  end if;
  if p_receber_ate is not null and p_forma is distinct from 'credito' then
    raise exception 'A data para receber vale só para conta paga no crédito.';
  end if;
  if p_receber_ate < p_data then
    raise exception 'A data para receber não pode ser antes da conta.';
  end if;
  -- Permissões, soma e bloqueios são conferidos aqui; se algo for recusado, nada abaixo acontece.
  perform public.salvar_conta(p_codigo, p_id, p_descricao, p_data, p_pagador, p_total, p_partes);
  update interno.contas set forma = p_forma, receber_ate = p_receber_ate where id = p_id;
  return public.estado(p_codigo);
end $$;
revoke all on function public.lancar_conta(text, uuid, text, date, uuid, bigint, jsonb, text, date) from public, anon, authenticated;
grant execute on function public.lancar_conta(text, uuid, text, date, uuid, bigint, jsonb, text, date) to anon;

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
        'forma', c.forma, 'receber_ate', c.receber_ate,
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
