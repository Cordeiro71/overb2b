import { waitingForDns, type DomainStatus } from '@/lib/domain-status';

export function DomainCheck({ box }: { box: DomainStatus }) {
  const checked = box.dns_checked_at;
  return (
    <span role="status" className="mt-1 block text-xs text-muted">
      {box.dns_score >= 90
        ? 'Domínio verificado.'
        : waitingForDns(box)
          ? 'Domínio pendente. Vamos conferir novamente.'
          : 'Domínio pendente. Revise os registros em Envio.'}
      {checked && (
        <time className="block" dateTime={checked}>
          Última verificação em {new Date(checked).toLocaleString('pt-BR', {
            day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
          })}
        </time>
      )}
    </span>
  );
}
