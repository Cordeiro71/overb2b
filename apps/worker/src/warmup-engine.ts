import { decryptJson, query, resolveSpintax, type MailboxCredentials } from '@overb2b/core';
import { sendPlainTextEmail } from './smtp-sender.js';

/**
 * Built-in Native Peer Warmup Engine (Cross-Domain / Cross-Tenant SaaS Pool)
 * Automatically pairs mailboxes from DIFFERENT domains (never self-sending) to build natural
 * engagement curves with ramp-up limits, natural Portuguese B2B dialogue variations, and spam rescue.
 */

const WARMUP_SUBJECTS = [
  '{Atualização|Resumo} {da reunião|do alinhamento} de {terça|quarta|hoje}',
  '{Confirmando|Validando} {o cronograma|os próximos passos} do projeto',
  '{Dúvida rápida|Ponto rápido} sobre {o relatório|a proposta|o planejamento}',
  '{Seguindo|Dando retorno} sobre nossa {conversa|troca} de ontem',
  '{Feedback|Revisão} do material enviado esta semana',
];

const WARMUP_BODIES = [
  '{Olá|Oi|Bom dia},\n\n{Tudo bem?|Espero que esteja tudo ótimo por aí.}\n\n{Passei os olhos no documento|Revisei os pontos que comentamos} e {faz total sentido seguir nessa linha|concordo com a priorização sugerida}. {Podemos alinhar os detalhes finais amanhã?|Me confirma se conseguimos fechar até sexta?}\n\n{Abraço|Abs|Obrigado}!',
  '{Oi|Olá},\n\n{Obrigado pelo envio rápido|Recebi aqui certinho}. {Já compartilhei com o restante do time|Vou consolidar os números ainda hoje} e te retorno com a versão atualizada.\n\n{Qualquer novidade me avisa|Seguimos em contato}!',
  '{Bom dia|Boa tarde},\n\n{Apenas confirmando|Passando para avisar} que {os ajustes foram aplicados|o cronograma ficou bem redondo}. {Quando tiver um minuto, dá uma olhada se está tudo de acordo.|Fico à disposição se precisar ajustar algum detalhe.}\n\n{Abraços|Grande abraço}!',
];

interface WarmupMailbox {
  id: string;
  organization_id: string;
  email: string;
  domain: string;
  display_name: string;
  credentials_enc: string;
  warmup_started_at: string;
  warmup_daily_target: number;
  warmup_ramp_per_day: number;
  warmup_sent_today: number;
}

export function computeRampTarget(
  startedAtIso: string,
  rampPerDay: number,
  maxDailyTarget: number,
): number {
  const daysElapsed = Math.max(
    1,
    Math.floor((Date.now() - new Date(startedAtIso).getTime()) / (24 * 60 * 60 * 1000)) + 1,
  );
  return Math.min(maxDailyTarget, daysElapsed * Math.max(1, rampPerDay));
}

export async function nativePool() {
  const res = await query<WarmupMailbox>(
    `select m.id, m.organization_id, m.email, m.domain, m.display_name, m.credentials_enc,
            m.warmup_started_at, m.warmup_daily_target, m.warmup_ramp_per_day, m.warmup_sent_today
     from mailboxes m
     join organizations o on o.id = m.organization_id
     where m.warmup_enabled = true
       and m.warmup_mode = 'native' and o.warmup_strategy <> 'external_only'
       and m.status in ('warming', 'ready', 'active')
       and coalesce(o.overroi_account_status, 'active') <> 'blocked'
     order by m.warmup_sent_today asc, random()
     limit 60`,
  );

  return res.rows;
}
export async function runWarmupTick(maxPairsPerTick = 8): Promise<number> {
  const pool = await nativePool();
  if (pool.length < 2) {
    return 0;
  }

  let sentPairs = 0;

  for (const sender of pool) {
    if (sentPairs >= maxPairsPerTick) break;

    const todayCap = computeRampTarget(
      sender.warmup_started_at,
      sender.warmup_ramp_per_day,
      sender.warmup_daily_target,
    );
    if (sender.warmup_sent_today >= todayCap) continue;

    // Prefer cross-domain and cross-organization recipients to avoid closed-loop clusters
    const crossOrgPeers = pool.filter(
      (p) =>
        p.id !== sender.id && p.domain !== sender.domain && p.organization_id !== sender.organization_id,
    );
    const crossDomainPeers = pool.filter((p) => p.id !== sender.id && p.domain !== sender.domain);
    const fallbackPeers = pool.filter((p) => p.id !== sender.id);

    const candidates =
      crossOrgPeers.length > 0
        ? crossOrgPeers
        : crossDomainPeers.length > 0
          ? crossDomainPeers
          : fallbackPeers;

    if (candidates.length === 0) continue;
    const recipient = candidates[Math.floor(Math.random() * candidates.length)];

    const subject = resolveSpintax(WARMUP_SUBJECTS[Math.floor(Math.random() * WARMUP_SUBJECTS.length)]);
    const bodyText = resolveSpintax(WARMUP_BODIES[Math.floor(Math.random() * WARMUP_BODIES.length)]);

    try {
      const credentials = decryptJson<MailboxCredentials>(sender.credentials_enc);
      const sendRes = await sendPlainTextEmail({
        fromEmail: sender.email,
        fromName: sender.display_name,
        toEmail: recipient.email,
        subject,
        bodyText,
        credentials,
        extraHeaders: {
          'X-OverB2B-Warmup': '1',
        },
      });

      await query(
        `insert into warmup_logs (organization_id, from_mailbox_id, to_mailbox_id, subject, message_id, status)
         values ($1, $2, $3, $4, $5, 'sent')`,
        [sender.organization_id, sender.id, recipient.id, subject, sendRes.messageId],
      );

      await query(
        `update mailboxes
         set warmup_sent_today = warmup_sent_today + 1, updated_at = now()
         where id = $1`,
        [sender.id],
      );

      await query(
        `insert into daily_stats (organization_id, mailbox_id, stat_date, warmup_sent)
         values ($1, $2, current_date, 1)
         on conflict (mailbox_id, stat_date)
         do update set warmup_sent = daily_stats.warmup_sent + 1`,
        [sender.organization_id, sender.id],
      );

      sentPairs += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await query(
        `insert into warmup_logs (organization_id, from_mailbox_id, to_mailbox_id, subject, status, error_message)
         values ($1, $2, $3, $4, 'failed', $5)`,
        [sender.organization_id, sender.id, recipient.id, subject, msg.slice(0, 400)],
      );
    }
  }

  return sentPairs;
}
