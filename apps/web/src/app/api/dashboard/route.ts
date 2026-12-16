import { query } from '@overb2b/core';
import { handleApiError, requireSession } from '@/lib/auth';

export async function GET(req: Request) {
  try {
    const session = await requireSession();
    const { searchParams } = new URL(req.url);
    const clientId = searchParams.get('clientId') || null;

    const days = Number(searchParams.get('days') || 30);
    if (![7, 14, 30, 90].includes(days))
      return Response.json({ error: 'Período inválido.' }, { status: 400 });
    const params: unknown[] = [session.organizationId];
    const clientFilterMailbox = clientId ? `and client_id = $2` : '';
    const clientFilterStats = clientId ? `and client_id = $2` : '';
    const clientFilterLeads = clientId ? `and client_id = $2` : '';
    const clientFilterThreads = clientId ? `and t.client_id = $2` : '';
    if (clientId) params.push(clientId);

    const [kpisRes, mailboxRes, chartRes, mxBreakdownRes, hotThreadsRes, clientsCountRes] =
      await Promise.all([
        query<{
          sent_30d: string;
          warmup_30d: string;
          replies_30d: string;
          interested_30d: string;
          bounces_30d: string;
        }>(
          `select
           coalesce(sum(emails_sent), 0)::text as sent_30d,
           coalesce(sum(warmup_sent), 0)::text as warmup_30d,
           coalesce(sum(replies_received), 0)::text as replies_30d,
           coalesce(sum(interested_replies), 0)::text as interested_30d,
           coalesce(sum(bounces), 0)::text as bounces_30d
         from daily_stats
         where organization_id = $1
           and stat_date between current_date - ${days - 1} and current_date
           ${clientFilterStats}`,
          params,
        ),
        query<{
          total: string;
          active_ready: string;
          warming: string;
          paused_bounce: string;
          avg_dns_score: string;
          daily_capacity: string;
          sent_today: string;
        }>(
          `select
           count(*)::text as total,
           count(*) filter (where status in ('ready', 'active'))::text as active_ready,
           count(*) filter (where status = 'warming')::text as warming,
           count(*) filter (where status = 'paused_bounce')::text as paused_bounce,
           coalesce(round(avg(dns_score)), 0)::text as avg_dns_score,
           coalesce(sum(daily_limit) filter (where status in ('ready', 'active')), 0)::text as daily_capacity,
           coalesce(sum(sent_today), 0)::text as sent_today
         from mailboxes
         where organization_id = $1 and archived_at is null ${clientFilterMailbox}`,
          params,
        ),
        query<{
          stat_date: string;
          day: number;
          emails_sent: number;
          warmup_sent: number;
          replies_received: number;
          bounces: number;
        }>(
          `select
           to_char(stat_date, 'DD/MM') as stat_date,
           daily_stats.stat_date - current_date as day,
           coalesce(sum(emails_sent), 0)::int as emails_sent,
           coalesce(sum(warmup_sent), 0)::int as warmup_sent,
           coalesce(sum(replies_received), 0)::int as replies_received,
           coalesce(sum(bounces), 0)::int as bounces
         from daily_stats
         where organization_id = $1
           and stat_date between current_date - ${days - 1} and current_date
           ${clientFilterStats}
         group by daily_stats.stat_date
         order by daily_stats.stat_date asc`,
          params,
        ),
        query<{ mx_provider: string; total: number }>(
          `select mx_provider, count(*)::int as total
         from leads
         where organization_id = $1 ${clientFilterLeads}
         group by mx_provider
         order by total desc`,
          params,
        ),
        query<{
          id: string;
          contact_email: string;
          contact_name: string | null;
          subject: string;
          ai_category: string;
          ai_summary: string | null;
          client_name: string | null;
          last_message_at: string;
        }>(
          `select t.id, t.contact_email, t.contact_name, t.subject, t.ai_category, t.ai_summary,
                c.name as client_name, t.last_message_at
         from threads t
         left join clients c on c.id = t.client_id
         where t.organization_id = $1
           and t.status = 'open' and t.last_message_at>=current_date-${days - 1}
           and t.ai_category in ('interested', 'info_requested')
           ${clientFilterThreads}
         order by t.last_message_at desc
         limit 6`,
          params,
        ),
        query<{ total_clients: string; active_campaigns: string; total_leads: string }>(
          `select
           (select count(*) from clients where organization_id = $1 and status = 'active')::text as total_clients,
           (select count(*) from campaigns where organization_id = $1 and status = 'active')::text as active_campaigns,
           (select count(*) from leads where organization_id = $1)::text as total_leads`,
          [session.organizationId],
        ),
      ]);

    const kpi = kpisRes.rows[0];
    const sent30 = Number(kpi?.sent_30d || 0);
    const replies30 = Number(kpi?.replies_30d || 0);
    const bounces30 = Number(kpi?.bounces_30d || 0);

    return Response.json({
      kpis: {
        sent30d: sent30,
        warmup30d: Number(kpi?.warmup_30d || 0),
        replies30d: replies30,
        interested30d: Number(kpi?.interested_30d || 0),
        bounces30d: bounces30,
        replyRate: sent30 > 0 ? Number(((replies30 / sent30) * 100).toFixed(2)) : 0,
        bounceRate: sent30 > 0 ? Number(((bounces30 / sent30) * 100).toFixed(2)) : 0,
        totalClients: Number(clientsCountRes.rows[0]?.total_clients || 0),
        activeCampaigns: Number(clientsCountRes.rows[0]?.active_campaigns || 0),
        totalLeads: Number(clientsCountRes.rows[0]?.total_leads || 0),
      },
      mailboxes: {
        total: Number(mailboxRes.rows[0]?.total || 0),
        activeReady: Number(mailboxRes.rows[0]?.active_ready || 0),
        warming: Number(mailboxRes.rows[0]?.warming || 0),
        pausedBounce: Number(mailboxRes.rows[0]?.paused_bounce || 0),
        avgDnsScore: Number(mailboxRes.rows[0]?.avg_dns_score || 0),
        dailyCapacity: Number(mailboxRes.rows[0]?.daily_capacity || 0),
        sentToday: Number(mailboxRes.rows[0]?.sent_today || 0),
      },
      periodDays: days,
      chart: chartRes.rows,
      mxBreakdown: mxBreakdownRes.rows,
      hotThreads: hotThreadsRes.rows,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
