'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
export function SectionNav({ name, items }: { name: string; items: [string, string][] }) {
  const path = usePathname();
  return (
    <nav aria-label={name} className="section-nav">
      {items.map(([href, label]) => (
        <Link href={href} key={href} aria-current={path === href ? 'page' : undefined}>
          {label}
        </Link>
      ))}
    </nav>
  );
}
export function CampaignNav() {
  return (
    <SectionNav
      name="Campanhas"
      items={[
        ['/campaigns', 'Sequências'],
        ['/automations', 'Fluxos'],
      ]}
    />
  );
}
export function CompanyNav() {
  return (
    <SectionNav
      name="Empresas"
      items={[
        ['/companies', 'Radar'],
        ['/companies/market', 'Buscar empresas'],
        ['/leads', 'Contatos'],
        ['/imports', 'Importar'],
      ]}
    />
  );
}
export function SendingNav() {
  return (
    <SectionNav
      name="Envio"
      items={[
        ['/mailboxes', 'Caixas'],
        ['/warmup', 'Aquecimento'],
      ]}
    />
  );
}
export function ClientNav() {
  return (
    <SectionNav
      name="Cliente"
      items={[
        ['/clients', 'Carteira'],
        ['/preferences', 'Preferências'],
        ['/imports', 'Importações e histórico'],
      ]}
    />
  );
}
