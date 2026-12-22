import {
  buildReplyHeaders,
  buildReplySubject,
  decryptJson,
  query,
  resolveSpintax,
  type MailboxCredentials,
} from '@overb2b/core';
import { sendPlainTextEmail } from './smtp-sender.js';
import { stopping } from './stop.js';

/**
 * Built-in warmup. Pairs mailboxes of the same organization (and the dedicated seed accounts), different
 * domains first, with ramp-up limits, natural Portuguese dialogue variations and spam rescue.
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

const WARMUP_REPLIES = [
  '{Perfeito|Combinado|Ótimo}, {obrigado pelo retorno|recebi aqui}. {Seguimos assim|Qualquer ajuste eu te aviso}.\n\n{Abraço|Abs}!',
  '{Oi|Olá},\n\n{Faz sentido para mim|Por mim está aprovado}. {Podemos seguir|Pode tocar} {nessa linha|como você sugeriu}.\n\n{Obrigado|Valeu}!',
  '{Recebido|Tudo certo por aqui}. {Vou olhar com calma e te respondo até amanhã|Te dou um retorno ainda hoje}.\n\n{Abraços|Até mais}!',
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
  is_seed_pool: boolean;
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
            m.warmup_started_at, m.warmup_daily_target, m.warmup_ramp_per_day, m.warmup_sent_today,
            m.is_seed_pool
     from mailboxes m
     join organizations o on o.id = m.organization_id
     where m.warmup_enabled = true
       and m.warmup_mode = 'native' and o.warmup_strategy <> 'external_only'
       and m.status in ('warming', 'ready', 'active')
       and coalesce(o.overroi_account_status, 'active') <> 'blocked'
       and m.archived_at is null
     order by m.warmup_sent_today asc, random()
     limit 60`,
  );

  return res.rows;
}
/** The score is the share of warmup messages that reached the inbox in 14 days. Few samples means no score. */
export async function refreshWarmupScores(): Promise<void> {
  await query(
    `with measured as (
       select from_mailbox_id id,count(*) total,count(*) filter(where landed='inbox') inbox from warmup_logs
       where created_at>now()-interval '14 days' and (landed is not null or status='failed') group by 1
     ), scored as (
       select m.id,case when s.total>=5 then round(100.0*s.inbox/s.total,2) end score
       from mailboxes m left join measured s on s.id=m.id where m.warmup_mode<>'external'
     )
     update mailboxes m set warmup_score=s.score from scored s
     where s.id=m.id and m.warmup_score is distinct from s.score`,
  );
}

async function countWarmup(mailbox: { id: string; organization_id: string }) {
  await query(
    'update mailboxes set warmup_sent_today = warmup_sent_today + 1, updated_at = now() where id = $1',
    [mailbox.id],
  );
  await query(
    `insert into daily_stats (organization_id, mailbox_id, stat_date, warmup_sent)
     values ($1, $2, current_date, 1)
     on conflict (mailbox_id, stat_date)
     do update set warmup_sent = daily_stats.warmup_sent + 1`,
    [mailbox.organization_id, mailbox.id],
  );
}

/** Answers part of the messages that arrived. A conversation is a better signal than one-way traffic. */
export async function sendWarmupReplies(limit = 6): Promise<number> {
  const { rows } = await query<
    WarmupMailbox & { log_id: string; to_email: string; subject: string; message_id: string }
  >(
    `select w.id log_id,w.subject,w.message_id,s.email to_email,m.id,m.organization_id,m.email,m.domain,m.display_name,
       m.credentials_enc,m.warmup_started_at,m.warmup_daily_target,m.warmup_ramp_per_day,m.warmup_sent_today
     from warmup_logs w join mailboxes m on m.id=w.to_mailbox_id join mailboxes s on s.id=w.from_mailbox_id
     join organizations o on o.id=m.organization_id
     where w.reply_due_at<=now() and w.reply_due_at>now()-interval '2 days' and w.replied_at is null
       and m.warmup_enabled and m.warmup_mode='native' and m.archived_at is null and s.archived_at is null
       and m.status in ('warming','ready','active') and o.warmup_strategy<>'external_only'
       and coalesce(o.overroi_account_status,'active')<>'blocked'
       -- A mailbox at its limit for today must not hold the answers of the others.
       and m.warmup_sent_today < least(m.warmup_daily_target,
         (floor(extract(epoch from now()-m.warmup_started_at)/86400)+1)*greatest(1,m.warmup_ramp_per_day))
     order by w.reply_due_at limit $1`,
    [limit],
  );
  let replies = 0;
  for (const r of rows) {
    const cap = computeRampTarget(r.warmup_started_at, r.warmup_ramp_per_day, r.warmup_daily_target);
    if (r.warmup_sent_today >= cap) continue;
    // Claim before sending. A lost answer is better than a repeated one.
    const claimed = await query(
      'update warmup_logs set replied_at=now() where id=$1 and replied_at is null returning id',
      [r.log_id],
    );
    if (!claimed.rowCount) continue;
    try {
      const headers = buildReplyHeaders({
        rootMessageId: r.message_id,
        lastMessageId: r.message_id,
        referencesChain: [],
      });
      await sendPlainTextEmail({
        fromEmail: r.email,
        fromName: r.display_name,
        toEmail: r.to_email,
        subject: buildReplySubject(r.subject),
        bodyText: resolveSpintax(WARMUP_REPLIES[Math.floor(Math.random() * WARMUP_REPLIES.length)]),
        credentials: decryptJson<MailboxCredentials>(r.credentials_enc),
        inReplyTo: headers.inReplyTo,
        references: headers.references,
        extraHeaders: { 'X-OverB2B-Warmup': '1' },
      });
      await query("update warmup_logs set status='replied' where id=$1", [r.log_id]);
      await countWarmup(r);
      replies += 1;
    } catch (err) {
      console.warn('[Warmup] Resposta não enviada:', err instanceof Error ? err.message : err);
    }
  }
  return replies;
}

export async function runWarmupTick(maxPairsPerTick = 8): Promise<number> {
  await refreshWarmupScores();
  const replies = await sendWarmupReplies();
  const pool = await nativePool();
  if (pool.length < 2) {
    return replies;
  }

  let sentPairs = 0;

  for (const sender of pool) {
    if (sentPairs >= maxPairsPerTick || stopping.now) break;

    const todayCap = computeRampTarget(
      sender.warmup_started_at,
      sender.warmup_ramp_per_day,
      sender.warmup_daily_target,
    );
    if (sender.warmup_sent_today >= todayCap) continue;

    // The screen promises "only between your own mailboxes". The dedicated seed accounts are the exception.
    const peers = pool.filter(
      (p) => p.id !== sender.id && (p.organization_id === sender.organization_id || p.is_seed_pool),
    );
    // Another domain is a better signal than the same one.
    const otherDomains = peers.filter((p) => p.domain !== sender.domain);
    const candidates = otherDomains.length > 0 ? otherDomains : peers;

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

      await countWarmup(sender);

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

  return sentPairs + replies;
}
