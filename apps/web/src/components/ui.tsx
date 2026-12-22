'use client';

import React from 'react';
import { X } from 'lucide-react';

export function Badge({
  children,
  variant = 'neutral',
}: {
  children: React.ReactNode;
  variant?: 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'primary';
}) {
  return (
    <span className="status" data-tone={variant}>
      {children}
    </span>
  );
}

export function MxBadge({ provider }: { provider: string }) {
  const map: Record<string, { label: string; variant: 'info' | 'primary' | 'warning' | 'neutral' }> = {
    google: { label: 'Google MX', variant: 'info' },
    microsoft: { label: 'Microsoft 365', variant: 'primary' },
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
    { label: string; variant: 'success' | 'info' | 'warning' | 'danger' | 'neutral' | 'primary' }
  > = {
    interested: { label: 'Interessado', variant: 'success' },
    info_requested: { label: 'Pediu informações', variant: 'info' },
    ooo: { label: 'Ausente (OOO)', variant: 'warning' },
    not_interested: { label: 'Sem interesse', variant: 'neutral' },
    unsubscribe: { label: 'Opt-out', variant: 'danger' },
    bounce: { label: 'Bounce', variant: 'danger' },
    unclassified: { label: 'A revisar', variant: 'primary' },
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

export function Metric({
  label,
  value,
  sublabel,
  tone = 'default',
}: {
  label: string;
  value: React.ReactNode;
  sublabel?: React.ReactNode;
  tone?: 'default' | 'success' | 'warning' | 'danger';
}) {
  return (
    <div className="metric">
      <p className="eyebrow">{label}</p>
      <strong
        className={
          tone === 'success'
            ? 'text-accent'
            : tone === 'danger'
              ? 'text-danger'
              : tone === 'warning'
                ? 'text-warning'
                : ''
        }
      >
        {value}
      </strong>
      {sublabel && <small>{sublabel}</small>}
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
  const ref = React.useRef<HTMLDialogElement>(null);
  const titleId = React.useId();
  const subtitleId = React.useId();
  React.useEffect(() => {
    const dialog = ref.current;
    if (open) dialog?.showModal();
    return () => dialog?.close();
  }, [open]);
  if (!open) return null;
  return (
    <dialog
      ref={ref}
      className={`modal ${maxWidth}`}
      aria-labelledby={titleId}
      aria-describedby={subtitle ? subtitleId : undefined}
      onCancel={(e) => {
        // A file picker inside the window sends the same event when it closes.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        onClose();
      }}
    >
      <header>
        <div>
          <h2 id={titleId}>{title}</h2>
          {subtitle && (
            <p id={subtitleId} className="mt-1 text-sm text-muted">
              {subtitle}
            </p>
          )}
        </div>
        <button type="button" onClick={onClose} className="icon-button" aria-label="Fechar">
          <X size={20} />
        </button>
      </header>
      <div className="modal-body">{children}</div>
    </dialog>
  );
}
