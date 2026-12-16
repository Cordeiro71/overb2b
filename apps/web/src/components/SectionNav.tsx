'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import type { View } from '@/app/(app)/companies/market/territory';
function SectionLink({ href, label }: { href: string; label: string }) {
  const path = usePathname();
  const router = useRouter();
  const prepare = () => {
    if (path !== href) router.prefetch(href);
  };
  return (
    <Link
      href={href}
      prefetch={false}
      onMouseEnter={prepare}
      onFocus={prepare}
      onTouchStart={prepare}
      aria-current={path === href ? 'page' : undefined}
    >
      {label}
    </Link>
  );
}
export function SectionNav({ name, items }: { name: string; items: [string, string][] }) {
  return (
    <nav aria-label={name} className="section-nav">
      {items.map(([href, label]) => (
        <SectionLink key={href} href={href} label={label} />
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
const views: [View, string][] = [
  ['lista', 'Lista'],
  ['mapa', 'Mapa'],
  ['mercado', 'Mercado'],
];
export function CompanyNav({ view, change }: { view?: View; change?: (next: View) => void }) {
  return (
    <nav aria-label="Empresas" className="section-nav company-nav">
      <SectionLink href="/companies" label="Radar" />
      {views.map(([id, label]) =>
        change ? (
          <button key={id} aria-pressed={view === id} onClick={() => change(id)}>
            {label}
          </button>
        ) : (
          <SectionLink key={id} href={'/companies/market?vista=' + id} label={label} />
        ),
      )}
      <SectionLink href="/leads" label="Contatos" />
      <SectionLink href="/imports" label="Importar" />
    </nav>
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
