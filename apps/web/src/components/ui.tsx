'use client';

import React from 'react';
import { X } from 'lucide-react';

export function Badge({
  children,
  variant = 'neutral',
}: {
  children: React.ReactNode;
  variant?: 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'purple';
}) {
  const styles: Record<string, string> = {
    neutral: 'bg-slate-100 text-slate-700 border-slate-200',
    success: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    warning: 'bg-amber-50 text-amber-700 border-amber-200',
    danger: 'bg-rose-50 text-rose-700 border-rose-200',
    info: 'bg-blue-50 text-blue-700 border-blue-200',
    purple: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${styles[variant]}`}
    >
      {children}
    </span>
  );
}

export function MxBadge({ provider }: { provider: string }) {
  const map: Record<string, { label: string; variant: 'info' | 'purple' | 'warning' | 'neutral' }> = {
    google: { label: 'Google MX', variant: 'info' },
    microsoft: { label: 'Microsoft 365', variant: 'purple' },
    zoho: { label: 'Zoho', variant: 'warning' },
    other: { label: 'SMTP / BR', variant: 'neutral' },
    unknown: { label: 'Sem MX', variant: 'neutral' },
  };
  const cfg = map[provider] || map.other;
  return <Badge variant={cfg.variant}>{cfg.label}</Badge>;
}

export function AiCategoryBadge({ category }: { category: string }) {
  const map: Record<
    string,
    { label: string; variant: 'success' | 'info' | 'warning' | 'danger' | 'neutral' | 'purple' }
  > = {
    interested: { label: 'Interessado', variant: 'success' },
    info_requested: { label: 'Pediu Info', variant: 'info' },
    ooo: { label: 'Ausente (OOO)', variant: 'warning' },
    not_interested: { label: 'Sem Interesse', variant: 'neutral' },
    unsubscribe: { label: 'Opt-out', variant: 'danger' },
    bounce: { label: 'Bounce', variant: 'danger' },
    unclassified: { label: 'A Revisar', variant: 'purple' },
  };
  const cfg = map[category] || map.unclassified;
  return <Badge variant={cfg.variant}>{cfg.label}</Badge>;
}

export function MailboxStatusBadge({ status }: { status: string }) {
  const map: Record<
    string,
    { label: string; variant: 'success' | 'info' | 'warning' | 'danger' | 'neutral' }
  > = {
    active: { label: 'Ativa', variant: 'success' },
    ready: { label: 'Pronta', variant: 'success' },
    warming: { label: 'Aquecendo', variant: 'warning' },
    paused_bounce: { label: 'Pausada (Bounce)', variant: 'danger' },
    error: { label: 'Erro', variant: 'danger' },
    disabled: { label: 'Desativada', variant: 'neutral' },
  };
  const cfg = map[status] || { label: status, variant: 'neutral' };
  return <Badge variant={cfg.variant}>{cfg.label}</Badge>;
}

export function KpiCard({
  label,
  value,
  sublabel,
  icon,
  tone = 'default',
}: {
  label: string;
  value: string | number;
  sublabel?: string;
  icon: React.ReactNode;
  tone?: 'default' | 'success' | 'warning' | 'danger';
}) {
  const iconTone: Record<string, string> = {
    default: 'bg-indigo-50 text-indigo-600',
    success: 'bg-emerald-50 text-emerald-600',
    warning: 'bg-amber-50 text-amber-600',
    danger: 'bg-rose-50 text-rose-600',
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-slate-500">{label}</p>
          <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {value}
          </p>
          {sublabel && <p className="mt-1 text-xs text-slate-500">{sublabel}</p>}
        </div>
        <div className={`rounded-lg p-2.5 ${iconTone[tone]}`}>{icon}</div>
      </div>
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  maxWidth = 'max-w-xl',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
      <div
        className={`w-full ${maxWidth} max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl`}
      >
        <div className="flex items-start justify-between border-b border-slate-100 px-6 py-4">
          <div>
            <h3 className="text-lg font-semibold text-slate-900">{title}</h3>
            {subtitle && <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>}
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Fechar"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="p-6">{children}</div>
      </div>
    </div>
  );
}
