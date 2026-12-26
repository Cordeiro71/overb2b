-- Apenas leitura. Uma linha por papel, sem endereços, nomes ou textos.
-- A população inclui quem nunca abriu o guia. Janela desde o cadastro da pessoa.
-- O primeiro resultado do membro é o rascunho. Para os demais é a confirmação de chegada.
with novas as (
  select u.role, u.created_at, g.started_at, g.completed_at,
         g.dismissed_at is not null or coalesce(etapas.dispensou,false) as dispensou,
         etapas.conferiu, etapas.salvou,
         exists(select 1 from first_delivery t where t.user_id=u.id
                and t.organization_id=u.organization_id and t.sent_at>now()-interval '7 days'
                and t.state='accepted') as aguardando
    from users u
    left join first_guide g on g.organization_id=u.organization_id and g.user_id=u.id
    left join lateral (
      select bool_or(f.dismissed_at is not null) as dispensou,
             bool_or(f.checked_at is not null) as conferiu,
             bool_or(f.saved_at is not null) as salvou
        from first_clients f
       where f.organization_id=u.organization_id and f.user_id=u.id
    ) etapas on true
   where u.created_at >= (select applied_at from schema_migrations where version='017_first_steps.sql')
)
select role as papel, count(*) as contas_novas,
       count(*) filter(where completed_at<=created_at+interval '24 hours') as resultado_em_24h,
       count(*) filter(where completed_at<=created_at+interval '7 days') as resultado_em_7_dias,
       percentile_cont(0.5) within group(order by completed_at-created_at) as tempo_mediano,
       count(*) filter(where started_at is null) as sem_inicio,
       count(*) filter(where completed_at is null and dispensou) as dispensaram,
       count(*) filter(where completed_at is null and not dispensou and started_at is not null
         and role<>'member' and not coalesce(conferiu,false) and not coalesce(salvou,false)) as na_caixa,
       count(*) filter(where completed_at is null and not dispensou and started_at is not null
         and (role='member' or conferiu) and not coalesce(salvou,false)) as na_mensagem,
       count(*) filter(where completed_at is null and not dispensou and salvou and not aguardando) as no_teste,
       count(*) filter(where completed_at is null and not dispensou and aguardando) as na_confirmacao
  from novas group by role order by role;
