'use client';
import { CampaignNav } from '@/components/SectionNav';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { send, sources, useData, warmData } from '@/lib/data';
import { Review } from '@/components/commercial/Review';
import StudyPanel from '@/components/commercial/Study';
import Link from 'next/link';
import { Pause, Play, Plus, Send, ShieldCheck, Sparkles, Trash2, UserPlus } from 'lucide-react';
import { useClientScope } from '@/components/ClientContext';
import { Badge } from '@/components/ui';

interface CampaignRow {
  id: string;
  client_id: string;
  client_name: string;
  name: string;
  status: string;
  mx_routing_enabled: boolean;
  plain_text_only: boolean;
  min_delay_minutes: number;
  max_delay_minutes: number;
  send_window_start: string;
  send_window_end: string;
  step_count: number;
  mailbox_count: number;
  total_enrolled: number;
  active_leads: number;
  replied_leads: number;
  bounced_leads: number;
}

export default function CampaignsPage() {
  const { selectedClientId, canManage } = useClientScope();
  const {
    data,
    error,
    reload: load,
  } = useData<{ campaigns: CampaignRow[] }>(sources.campaigns(selectedClientId), { every: 60_000 });
  const campaigns = data?.campaigns || [];
  const router = useRouter();
  const prepare = (id: string) => {
    router.prefetch('/campaigns/' + id);
    void warmData(['/api/campaigns/' + id]);
  };
  const [review, setReview] = useState<{ campaign: CampaignRow; activate: boolean }>();
  const [banner, setBanner] = useState<string | null>(null);

  async function toggleStatus(c: CampaignRow) {
    if (c.status !== 'active') {
      setReview({ campaign: c, activate: true });
      return;
    }
    try {
      await send(`/api/campaigns/${c.id}`, 'PATCH', { status: 'paused' });
      setBanner(c.name + ' pausada.');
    } catch (e) {
      setBanner((e as Error).message);
    }
    await load();
  }

  async function deleteCampaign(c: CampaignRow) {
    if (
      !confirm(
        'Excluir ' +
          c.name +
          '? Se ela já enviou mensagens, será encerrada e o histórico continuará disponível.',
      )
    )
      return;
    try {
      const r = await send<{ completed?: boolean }>(`/api/campaigns/${c.id}`, 'DELETE');
      setBanner(c.name + (r.completed ? ' encerrada. O histórico continua disponível.' : ' excluída.'));
    } catch (e) {
      setBanner((e as Error).message);
    }
    await load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="page-title">Campanhas</h1>
        </div>
        <Link href="/campaigns/new" className="btn">
          <Plus className="h-4 w-4" />
          Nova campanha
        </Link>
      </div>
      <CampaignNav />

      {review && (
        <Review
          {...review}
          close={() => setReview(undefined)}
          done={(n) => {
            setBanner((review.activate ? 'Campanha ativada. ' : '') + n + ' novos contatos inscritos.');
            setReview(undefined);
            void load();
          }}
        />
      )}
      {banner && (
        <div className="border border-line bg-positive px-4 py-3 text-sm font-medium text-accent">
          {banner}
        </div>
      )}

      {error ? (
        <button className="text-sm text-danger" onClick={load}>
          {error}
        </button>
      ) : !data ? (
        <div className="space-y-3">
          {[1, 2].map((i) => (
            <div key={i} className="h-32 animate-pulse bg-line" />
          ))}
        </div>
      ) : campaigns.length === 0 ? (
        <div className="border border-dashed border-rule bg-white p-12 text-center">
          <Send className="mx-auto h-10 w-10 text-muted" />
          <p className="mt-3 text-sm font-semibold text-copy">Nenhuma campanha criada ainda</p>
          <p className="mt-1 text-xs text-muted">Comece pela meta ou pela primeira mensagem.</p>
          <Link href="/campaigns/new" className="mt-4 btn">
            <Plus className="h-4 w-4" /> Criar campanha
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          {campaigns.map((c) => {
            const replyRate =
              c.total_enrolled > 0 ? ((c.replied_leads / c.total_enrolled) * 100).toFixed(1) : '0.0';
            return (
              <div key={c.id} className="sheet">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-bold text-ink">
                        <Link className="hover:underline" prefetch={false} onMouseEnter={() => prepare(c.id)} onFocus={() => prepare(c.id)} href={'/campaigns/' + c.id}>
                          {c.name}
                        </Link>
                      </h3>
                      <Badge
                        variant={
                          c.status === 'active'
                            ? 'success'
                            : c.status === 'paused'
                              ? 'warning'
                              : 'neutral'
                        }
                      >
                        {c.status === 'active'
                          ? 'Ativa'
                          : c.status === 'paused'
                            ? 'Pausada'
                            : c.status === 'draft'
                              ? 'Rascunho'
                              : 'Concluída'}
                      </Badge>
                      <Badge variant="neutral">{c.client_name}</Badge>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
                      {c.mx_routing_enabled && (
                        <span className="inline-flex items-center gap-1 bg-soft px-2 py-0.5 font-medium text-accent">
                          <Sparkles className="h-3 w-3" /> Caixa por provedor
                        </span>
                      )}
                      {c.plain_text_only && (
                        <span className="inline-flex items-center gap-1 bg-positive px-2 py-0.5 font-medium text-accent">
                          <ShieldCheck className="h-3 w-3" /> Texto simples
                        </span>
                      )}
                      <span>
                        Jitter: {c.min_delay_minutes}–{c.max_delay_minutes} min • Janela:{' '}
                        {c.send_window_start}–{c.send_window_end}
                      </span>
                      <span>
                        • {c.step_count} passo(s) • {c.mailbox_count} caixa(s)
                      </span>
                    </div>
                  </div>

                  {canManage && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        onClick={() => setReview({ campaign: c, activate: false })}
                        className="inline-flex items-center gap-1.5 border border-line px-3 py-1.5 text-xs font-semibold text-copy hover:bg-canvas"
                        title="Inscrever novos leads válidos do cliente"
                      >
                        <UserPlus className="h-3.5 w-3.5" />
                        Inscrever contatos
                      </button>
                      <button
                        onClick={() => toggleStatus(c)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white ${
                          c.status === 'active'
                            ? 'bg-warning hover:bg-warning'
                            : 'bg-accent hover:bg-accent'
                        }`}
                      >
                        {c.status === 'active' ? (
                          <>
                            <Pause className="h-3.5 w-3.5" /> Pausar
                          </>
                        ) : (
                          <>
                            <Play className="h-3.5 w-3.5" /> Revisar e ativar
                          </>
                        )}
                      </button>
                      <button
                        aria-label={`Excluir campanha ${c.name}`}
                        onClick={() => deleteCampaign(c)}
                        className="border border-line p-1.5 text-muted hover:border-line hover:bg-negative hover:text-danger"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>

                <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-4 bg-soft p-4 text-xs">
                  <div>
                    <p className="text-muted">Inscritos</p>
                    <p className="mt-0.5 text-base font-bold text-ink tabular-nums">{c.total_enrolled}</p>
                  </div>
                  <div>
                    <p className="text-muted">Na fila ou ativos</p>
                    <p className="mt-0.5 text-base font-bold text-accent tabular-nums">
                      {c.active_leads}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted">Respostas</p>
                    <p className="mt-0.5 text-base font-bold text-accent tabular-nums">
                      {c.replied_leads} ({replyRate}%)
                    </p>
                  </div>
                  <div>
                    <p className="text-muted">Devoluções</p>
                    <p className="mt-0.5 text-base font-bold text-danger tabular-nums">
                      {c.bounced_leads}
                    </p>
                  </div>
                </div>
                {canManage && <StudyPanel client={c.client_id} campaign={c.id} />}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
