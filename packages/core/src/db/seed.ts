import { closePool, query } from './pool.js';
import { runMigrations } from './migrate.js';
import { hashPassword } from '../security/password.js';
import { encryptJson } from '../security/crypto.js';
import { buildPresetDefinition } from '../automations/presets.js';

export async function seedDemoData(): Promise<void> {
  // The demo owner has a public password.
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_SEED !== 'true')
    throw new Error('Os dados de demonstração não podem ser criados em produção.');
  await runMigrations();

  const existingOrg = await query<{ id: string }>(
    `select id from organizations where slug = 'overb2b-demo'`,
  );
  if (existingOrg.rows.length > 0) {
    console.log('[OverB2B] Seed já aplicado (overb2b-demo existe).');
    return;
  }

  const orgRes = await query<{ id: string }>(
    `insert into organizations (name, slug, plan, warmup_strategy)
     values ('Agência OverB2B Demo', 'overb2b-demo', 'agency_starter', 'hybrid')
     returning id`,
  );
  const orgId = orgRes.rows[0].id;

  await query(
    `insert into users (organization_id, email, name, password_hash, role)
     values ($1, 'admin@overb2b.com.br', 'Lucas Founder', $2, 'owner')`,
    [orgId, await hashPassword('OverB2B#2026')],
  );

  // Two isolated agency clients
  const client1 = await query<{ id: string }>(
    `insert into clients (organization_id, name, company_domain, industry, icp_profile, notes)
     values ($1, 'Vertex Cloud SaaS', 'vertexcloud.com.br', 'SaaS B2B', 'google', 'Prospecção de CTOs e Heads de Engenharia')
     returning id`,
    [orgId],
  );
  const client2 = await query<{ id: string }>(
    `insert into clients (organization_id, name, company_domain, industry, icp_profile, notes)
     values ($1, 'NorteLog Indústria', 'nortelog.ind.br', 'Logística & Indústria', 'microsoft', 'Prospecção de Diretores de Supply Chain (muito Outlook)')
     returning id`,
    [orgId],
  );

  const c1Id = client1.rows[0].id;
  const c2Id = client2.rows[0].id;

  const sampleCreds = encryptJson({
    smtpHost: 'mailpit',
    smtpPort: 1025,
    smtpSecure: false,
    imapHost: 'mailpit',
    imapPort: 1143,
    imapSecure: false,
    username: 'demo@tryvertexcloud.com',
    password: 'demo-password',
  });

  const dnsPerfect = JSON.stringify({
    score: 100,
    mx: { ok: true, provider: 'google', primaryHost: 'aspmx.l.google.com' },
    spf: { ok: true, record: 'v=spf1 include:_spf.google.com ~all' },
    dkim: { ok: true, selectorFound: 'google' },
    dmarc: { ok: true, policy: 'quarantine', record: 'v=DMARC1; p=quarantine' },
    recommendations: [],
  });

  const dnsMs = JSON.stringify({
    score: 95,
    mx: { ok: true, provider: 'microsoft', primaryHost: 'trynortelog-com.mail.protection.outlook.com' },
    spf: { ok: true, record: 'v=spf1 include:spf.protection.outlook.com -all' },
    dkim: { ok: true, selectorFound: 'selector1' },
    dmarc: { ok: true, policy: 'none', record: 'v=DMARC1; p=none' },
    recommendations: ['Considere elevar DMARC para p=quarantine após 30 dias.'],
  });

  const mb1 = await query<{ id: string }>(
    `insert into mailboxes (
       organization_id, client_id, email, domain, display_name, provider, mx_group,
       credentials_enc, daily_limit, sent_today, sent_total, bounced_total, bounce_rate,
       status, warmup_enabled, warmup_mode, warmup_started_at, warmup_daily_target, warmup_sent_today, warmup_score,
       dns_health, dns_score, dns_checked_at
     ) values (
       $1, $2, 'lucas@tryvertexcloud.com', 'tryvertexcloud.com', 'Lucas | Vertex Cloud', 'google', 'google',
       $3, 30, 18, 412, 4, 0.97,
       'active', true, 'native', now() - interval '22 days', 20, 14, 98.50,
       $4::jsonb, 100, now()
     ) returning id`,
    [orgId, c1Id, sampleCreds, dnsPerfect],
  );

  const mb2 = await query<{ id: string }>(
    `insert into mailboxes (
       organization_id, client_id, email, domain, display_name, provider, mx_group,
       credentials_enc, daily_limit, sent_today, sent_total, bounced_total, bounce_rate,
       status, warmup_enabled, warmup_mode, warmup_started_at, warmup_daily_target, warmup_sent_today, warmup_score,
       dns_health, dns_score, dns_checked_at
     ) values (
       $1, $2, 'mariana@trynortelog.com', 'trynortelog.com', 'Mariana | NorteLog', 'microsoft', 'microsoft',
       $3, 25, 11, 290, 2, 0.69,
       'active', true, 'native', now() - interval '19 days', 20, 16, 97.20,
       $4::jsonb, 95, now()
     ) returning id`,
    [orgId, c2Id, sampleCreds, dnsMs],
  );

  await query(
    `insert into mailboxes (
       organization_id, client_id, email, domain, display_name, provider, mx_group,
       credentials_enc, daily_limit, sent_today, sent_total, bounced_total, bounce_rate,
       status, warmup_enabled, warmup_mode, warmup_started_at, warmup_daily_target, warmup_sent_today, warmup_score,
       dns_health, dns_score, dns_checked_at
     ) values (
       $1, $2, 'comercial@getvertexcloud.com', 'getvertexcloud.com', 'Equipe Vertex', 'maildoso', 'other',
       $3, 15, 0, 0, 0, 0,
       'warming', true, 'native', now() - interval '8 days', 15, 9, 96.00,
       $4::jsonb, 100, now()
     )`,
    [orgId, c1Id, sampleCreds, dnsPerfect],
  );

  // Sample leads across Google, Microsoft, and BR SMB
  const lead1 = await query<{ id: string }>(
    `insert into leads (organization_id, client_id, email, first_name, last_name, company, role_title, mx_host, mx_provider, validation_status, validation_provider, validated_at, status)
     values ($1, $2, 'rodrigo@fintechalpha.com.br', 'Rodrigo', 'Almeida', 'Fintech Alpha', 'CTO', 'aspmx.l.google.com', 'google', 'pending', 'native_dns', now(), 'replied')
     returning id`,
    [orgId, c1Id],
  );
  const lead2 = await query<{ id: string }>(
    `insert into leads (organization_id, client_id, email, first_name, last_name, company, role_title, mx_host, mx_provider, validation_status, validation_provider, validated_at, status)
     values ($1, $2, 'carla.mendes@industrialtop.com.br', 'Carla', 'Mendes', 'Industrial Top', 'Diretora de Operações', 'industrialtop-com-br.mail.protection.outlook.com', 'microsoft', 'pending', 'native_dns', now(), 'replied')
     returning id`,
    [orgId, c2Id],
  );
  await query(
    `insert into leads (organization_id, client_id, email, first_name, last_name, company, role_title, mx_host, mx_provider, validation_status, validation_provider, validated_at, status)
     values
       ($1, $2, 'thiago@agenciapulse.com.br', 'Thiago', 'Costa', 'Agência Pulse', 'Sócio', 'aspmx.l.google.com', 'google', 'pending', 'native_dns', now(), 'active'),
       ($1, $2, 'fernanda@padariacentral.com.br', 'Fernanda', 'Lima', 'Grupo Central', 'Diretora', 'mx.a.locaweb.com.br', 'other', 'pending', 'native_dns', now(), 'active')`,
    [orgId, c1Id],
  );

  // Sample active campaign
  const camp1 = await query<{ id: string }>(
    `insert into campaigns (organization_id, client_id, name, status, mx_routing_enabled, plain_text_only)
     values ($1, $2, 'Outbound CTOs Fintechs BR — Q4', 'active', true, true)
     returning id`,
    [orgId, c1Id],
  );
  await query(
    `insert into campaign_steps (campaign_id, step_order, delay_days, subject_template, body_template, is_reply_in_thread)
     values
       ($1, 1, 0, '{Dúvida rápida|Pergunta rápida} sobre infra na {{company}}', '{Olá|Oi} {{first_name}},\n\nVi que vocês estão escalando o time de engenharia na {{company}}.\n\nTemos ajudado CTOs a reduzir em 35% o custo de cloud sem trocar de stack. Faz sentido trocarmos 10 minutos esta semana?', true),
       ($1, 2, 3, 'Re: Dúvida rápida sobre infra na {{company}}', '{{first_name}}, passando só para subir este e-mail caso tenha ficado perdido na caixa.\n\nSe preferir, posso enviar um comparativo rápido de 1 página por aqui mesmo.', true)`,
    [camp1.rows[0].id],
  );
  await query(
    `insert into campaign_mailboxes (campaign_id, mailbox_id) values ($1, $2)`,
    [camp1.rows[0].id, mb1.rows[0].id],
  );

  // Sample Visual Automation Flow (Overmail-style canvas pre-populated!)
  const auto1 = await query<{ id: string }>(
    `insert into automations (
       organization_id, client_id, name, description, status, trigger_kind, definition,
       entered_count, completed_count, goal_count
     ) values ($1, $2, 'Fluxo Outbound CTOs — 3 Toques + Meta', 'Cadência visual completa com espera por resposta e breakup leve', 'active', 'lead_imported', $3::jsonb, 14, 5, 3)
     returning id`,
    [orgId, c1Id, JSON.stringify(buildPresetDefinition('outbound_classic'))],
  );
  await query(
    `insert into automation_mailboxes (automation_id, mailbox_id) values ($1, $2)`,
    [auto1.rows[0].id, mb1.rows[0].id],
  );
  const run1 = await query<{ id: string }>(
    `insert into automation_runs (
       automation_id, organization_id, client_id, lead_id, assigned_mailbox_id,
       status, outcome, current_node_id, entered_at, finished_at
     ) values ($1, $2, $3, $4, $5, 'completed', 'goal', 'exit_goal', now() - interval '2 days', now() - interval '25 minutes')
     returning id`,
    [auto1.rows[0].id, orgId, c1Id, lead1.rows[0].id, mb1.rows[0].id],
  );
  await query(
    `insert into automation_step_logs (automation_id, run_id, node_id, node_type, status, handle_taken)
     values
       ($1, $2, 'trigger', 'trigger', 'completed', 'next'),
       ($1, $2, 'email_1', 'send_email', 'completed', 'next'),
       ($1, $2, 'wait_reply_1', 'wait', 'completed', 'next'),
       ($1, $2, 'tag_replied', 'update_lead', 'completed', 'next'),
       ($1, $2, 'exit_goal', 'exit', 'completed', null)`,
    [auto1.rows[0].id, run1.rows[0].id],
  );

  // Sample Unibox Threads (Hot Lead + Info Requested)
  const t1 = await query<{ id: string }>(
    `insert into threads (
       organization_id, client_id, mailbox_id, lead_id, campaign_id,
       contact_email, contact_name, subject, root_message_id, last_message_id, references_chain,
       ai_category, ai_confidence, ai_summary, ai_suggested_reply, is_unread, last_message_at
     ) values (
       $1, $2, $3, $4, $5,
       'rodrigo@fintechalpha.com.br', 'Rodrigo Almeida', 'Dúvida rápida sobre infra na Fintech Alpha',
       '<demo-root-1@tryvertexcloud.com>', '<demo-reply-1@fintechalpha.com.br>', array['<demo-root-1@tryvertexcloud.com>'],
       'interested', 0.960,
       'Rodrigo está revisando a fatura de cloud e pediu horários para amanhã.',
       'Obrigado, Rodrigo! Qual horário funciona melhor para você?',
       true, now() - interval '25 minutes'
     ) returning id`,
    [orgId, c1Id, mb1.rows[0].id, lead1.rows[0].id, camp1.rows[0].id],
  );

  await query(
    `insert into messages (thread_id, organization_id, mailbox_id, direction, from_email, to_email, subject, body_text, message_id, sent_at)
     values
       ($1, $2, $3, 'outbound', 'lucas@tryvertexcloud.com', 'rodrigo@fintechalpha.com.br', 'Dúvida rápida sobre infra na Fintech Alpha', 'Olá Rodrigo,\n\nVi que vocês estão escalando o time de engenharia na Fintech Alpha.\n\nTemos ajudado CTOs a reduzir em 35% o custo de cloud sem trocar de stack. Faz sentido trocarmos 10 minutos esta semana?', '<demo-root-1@tryvertexcloud.com>', now() - interval '5 hours'),
       ($1, $2, $3, 'inbound', 'rodrigo@fintechalpha.com.br', 'lucas@tryvertexcloud.com', 'Re: Dúvida rápida sobre infra na Fintech Alpha', 'Oi Lucas, faz sentido sim! Estamos justamente revisando nossa fatura de cloud para o próximo trimestre. Quais horários você tem amanhã?', '<demo-reply-1@fintechalpha.com.br>', now() - interval '25 minutes')`,
    [t1.rows[0].id, orgId, mb1.rows[0].id],
  );

  const t2 = await query<{ id: string }>(
    `insert into threads (
       organization_id, client_id, mailbox_id, lead_id,
       contact_email, contact_name, subject, root_message_id, last_message_id, references_chain,
       ai_category, ai_confidence, ai_summary, ai_suggested_reply, is_unread, last_message_at
     ) values (
       $1, $2, $3, $4,
       'carla.mendes@industrialtop.com.br', 'Carla Mendes', 'Otimização de rotas na Industrial Top',
       '<demo-root-2@trynortelog.com>', '<demo-reply-2@industrialtop.com.br>', array['<demo-root-2@trynortelog.com>'],
       'info_requested', 0.910,
       'Pediu material resumido sobre como funciona a integração com ERP.',
       'Claro, Carla! Nossa integração conecta direto via API ou exportação diária nos principais ERPs industriais (TOTVS/SAP) em menos de 1 semana. Posso te mandar um resumo de 1 página aqui ou fazer uma demo de 10 minutos?',
       true, now() - interval '2 hours'
     ) returning id`,
    [orgId, c2Id, mb2.rows[0].id, lead2.rows[0].id],
  );

  await query(
    `insert into messages (thread_id, organization_id, mailbox_id, direction, from_email, to_email, subject, body_text, message_id, sent_at)
     values
       ($1, $2, $3, 'outbound', 'mariana@trynortelog.com', 'carla.mendes@industrialtop.com.br', 'Otimização de rotas na Industrial Top', 'Olá Carla, tudo bem?\n\nAjudamos indústrias a cortar até 18% do frete fracionado conectando direto ao ERP. Posso mostrar como funciona?', '<demo-root-2@trynortelog.com>', now() - interval '1 day'),
       ($1, $2, $3, 'inbound', 'carla.mendes@industrialtop.com.br', 'mariana@trynortelog.com', 'Re: Otimização de rotas na Industrial Top', 'Oi Mariana, pode me enviar mais detalhes de como vocês integram com TOTVS e qual a faixa de investimento?', '<demo-reply-2@industrialtop.com.br>', now() - interval '2 hours')`,
    [t2.rows[0].id, orgId, mb2.rows[0].id],
  );

  // Daily stats for last 7 days so dashboard charts look rich immediately
  for (let d = 6; d >= 0; d -= 1) {
    const sentA = 18 + ((6 - d) * 3);
    const sentB = 12 + ((6 - d) * 2);
    await query(
      `insert into daily_stats (organization_id, client_id, mailbox_id, stat_date, emails_sent, warmup_sent, replies_received, interested_replies, bounces)
       values
         ($1, $2, $3, current_date - ($4::int), $5, 18, $6, $7, $8),
         ($1, $9, $10, current_date - ($4::int), $11, 16, $12, $13, 0)
       on conflict (mailbox_id, stat_date) do nothing`,
      [
        orgId,
        c1Id,
        mb1.rows[0].id,
        d,
        sentA,
        d % 2 === 0 ? 3 : 2,
        d === 0 || d === 2 ? 1 : 0,
        d === 4 ? 1 : 0,
        c2Id,
        mb2.rows[0].id,
        sentB,
        d % 3 === 0 ? 2 : 1,
        d === 1 ? 1 : 0,
      ],
    );
  }

  console.log('[OverB2B] Seed concluído! Login demo: admin@overb2b.com.br / OverB2B#2026');
}

const isDirectRun =
  process.argv[1] &&
  (process.argv[1].endsWith('seed.ts') || process.argv[1].endsWith('seed.js'));

if (isDirectRun) {
  seedDemoData()
    .then(() => closePool())
    .catch((err) => {
      console.error('[OverB2B] Seed error:', err);
      process.exit(1);
    });
}
