'use client';

import React, { useEffect, useState, useRef } from 'react';
import Link, { useLinkStatus } from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Menu,
  X,
  ChevronsUpDown,
  PanelLeft,
  Building2,
  ArrowUpRight,
  ChartNoAxesColumn,
  Inbox,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Mail,
  MessageSquarePlus,
  Send,
  Settings,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { OverRoiAppSwitcher, type OverRoiApp } from '@overroi/id-sdk/react';
import { Brand } from './Brand';
import { useClientScope } from './ClientContext';
import { clearData, sources, warmData } from '@/lib/data';

interface AppShellProps {
  user: {
    name: string;
    email: string;
    organizationName: string;
    linkedToOverRoi?: boolean;
  };
  idUrl?: string;
  plan?: string;
  plansUrl?: string;
  children: React.ReactNode;
}

const groups = [
  {
    title: 'Operação',
    items: [
      { href: '/dashboard', label: 'Hoje', icon: LayoutDashboard },
      { href: '/unibox', label: 'Conversas', icon: Inbox },
      { href: '/companies', label: 'Empresas', icon: Users },
      { href: '/campaigns', label: 'Campanhas', icon: Send },
      { href: '/results', label: 'Resultados', icon: ChartNoAxesColumn },
    ],
  },
  {
    title: 'Administração',
    items: [
      { href: '/mailboxes', label: 'Envio', icon: Mail },
      { href: '/settings', label: 'Organização', icon: Settings },
    ],
  },
];
const sections: Record<string, string> = {
  leads: '/companies',
  automations: '/campaigns',
  warmup: '/mailboxes',
};
// What each destination asks for when it opens.
const needs: Record<string, (client: string) => string[]> = {
  '/dashboard': (c) => [sources.today(c)],
  '/unibox': (c) => [sources.inbox(c)],
  '/companies': (c) => (c ? [sources.commercial(c), sources.commercial(c, 'radar')] : []),
  '/campaigns': (c) => [sources.campaigns(c)],
  '/results': (c) => [sources.dashboard(c)],
  '/mailboxes': (c) => [sources.mailboxes(c)],
};
function PendingRoute() {
  const { pending } = useLinkStatus();
  return pending ? (
    <span aria-label="Abrindo" role="status" className="ml-auto h-1.5 w-1.5 rounded-full bg-accent" />
  ) : null;
}

export function AppShell({
  user,
  idUrl = 'https://id.overroi.app',
  plan,
  plansUrl,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { ready, clients, selectedClientId, setSelectedClientId, canManage } = useClientScope();
  // Prepare the page and its data before the click. The destination confirms the data when it opens.
  const [warm, setWarm] = useState(false);
  useEffect(() => {
    const connection = (
      navigator as Navigator & {
        connection?: { saveData?: boolean; effectiveType?: string };
      }
    ).connection;
    if (connection?.saveData || connection?.effectiveType?.includes('2g')) return;
    const timer = window.setTimeout(() => setWarm(true), 600);
    return () => window.clearTimeout(timer);
  }, []);
  const prepare = (path: string) => {
    if (path === pathname) return;
    router.prefetch(path);
    void warmData(needs[path]?.(selectedClientId) || []);
  };
  useEffect(() => {
    if (!warm || !ready) return;
    const timer = window.setTimeout(() => {
      const open = needs[window.location.pathname]?.(selectedClientId) || [];
      const urls = ['/dashboard', '/unibox', '/campaigns', '/results', '/mailboxes'].flatMap((p) =>
        needs[p](selectedClientId),
      );
      void warmData(urls.filter((u) => !open.includes(u)));
    }, 900);
    return () => window.clearTimeout(timer);
  }, [warm, ready, selectedClientId]);

  const [workerOnline, setWorkerOnline] = useState<'loading' | 'online' | 'offline'>('loading');
  const [dryRun, setDryRun] = useState(false);
  const [ecosystemApps, setEcosystemApps] = useState<OverRoiApp[]>([]);
  const [currentSlug, setCurrentSlug] = useState('overb2b');

  useEffect(() => {
    let active = true;
    const check = async () => {
      if (document.hidden) return;
      try {
        const res = await fetch('/api/health', { priority: 'low' });
        if (!res.ok) throw new Error('Serviço indisponível');
        const data = (await res.json()) as {
          worker?: { status?: string; dryRun?: boolean };
        };
        if (!active) return;
        setWorkerOnline(data.worker?.status === 'ok' ? 'online' : 'offline');
        setDryRun(Boolean(data.worker?.dryRun));
      } catch {
        if (active) setWorkerOnline('offline');
      }
    };
    check();
    const timer = setInterval(check, 30_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    let active = true;
    fetch('/api/overroi/apps', { priority: 'low' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { enabled?: boolean; current?: string; apps?: OverRoiApp[] } | null) => {
        if (!active || !data?.enabled || !Array.isArray(data.apps)) return;
        setEcosystemApps(data.apps);
        if (data.current) setCurrentSlug(data.current);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    clearData();
    // A full load also drops the pages kept in memory.
    window.location.assign('/login');
  }

  const suggestionsUrl = `${idUrl.replace(/\/+$/, '')}/sugestoes?app=${encodeURIComponent(currentSlug)}`;

  const drawer = useRef<HTMLDialogElement>(null);
  const [collapsed, setCollapsed] = useState(false);
  const close = () => drawer.current?.close();

  useEffect(() => {
    const wide = window.matchMedia('(min-width: 1024px)');
    wide.addEventListener('change', close);
    return () => wide.removeEventListener('change', close);
  }, []);

  const navigation = (
    <div className="sidebar">
      <div className="brand-row">
        <Link href="/dashboard" prefetch={false} onClick={close}>
          <Brand />
        </Link>
        <button className="icon-button lg:hidden" aria-label="Fechar menu" onClick={close}>
          <X size={19} />
        </button>
      </div>
      <nav aria-label="Principal">
        {groups.map((group) => (
          <section key={group.title}>
            <h2 className="eyebrow">{group.title}</h2>
            {group.items.map(({ href, label, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                prefetch={warm && pathname !== href}
                onMouseEnter={() => prepare(href)}
                onFocus={() => prepare(href)}
                onTouchStart={() => prepare(href)}
                onClick={close}
                aria-current={
                  sections[pathname.split('/')[1]] === href ||
                  pathname === href ||
                  pathname.startsWith(href + '/')
                    ? 'page'
                    : undefined
                }
              >
                <Icon size={17} />
                {label}
                <PendingRoute />
              </Link>
            ))}
          </section>
        ))}
        <section>
          <h2 className="eyebrow">Ajuda</h2>
          <Link href="/dashboard?primeiros=1" prefetch={false} onClick={(e) => {
            close();
            if (pathname !== '/dashboard' || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            window.dispatchEvent(new Event('first-steps:open'));
          }}>
            <ListChecks size={17} />
            Primeiros passos
          </Link>
        </section>
      </nav>
      <a className="feedback" href={suggestionsUrl} target="_blank" rel="noopener noreferrer">
        <MessageSquarePlus size={16} /> Sugestões <ArrowUpRight size={14} className="ml-auto" />
      </a>
      <div className="profile">
        <span aria-hidden="true">
          {user.name
            .trim()
            .split(/\s+/)
            .slice(0, 2)
            .map((n) => n[0])
            .join('')
            .toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            <strong className="truncate">{user.name}</strong>
            {user.linkedToOverRoi && (
              <ShieldCheck aria-label="OverRoi ID vinculado" size={14} className="shrink-0 text-accent" />
            )}
          </div>
          <p className="truncate text-xs text-muted">{user.organizationName}</p>
        </div>
        <button className="icon-button" onClick={handleLogout} title="Sair" aria-label="Sair">
          <LogOut size={16} />
        </button>
      </div>
    </div>
  );

  return (
    <div className={collapsed ? 'workspace collapsed' : 'workspace'}>
      <a className="skip-link" href="#conteudo">
        Ir para o conteúdo
      </a>
      <aside id="navigation">{navigation}</aside>
      <dialog
        ref={drawer}
        aria-label="Navegação"
        className="drawer"
        onClick={(e) => {
          if (e.target === drawer.current) close();
        }}
      >
        {navigation}
      </dialog>
      <header className="toolbar">
        <button
          className="icon-button lg:hidden"
          aria-label="Abrir menu"
          onClick={() => drawer.current?.showModal()}
        >
          <Menu size={21} />
        </button>
        <button
          className="icon-button hidden lg:inline-flex"
          aria-label="Alternar menu"
          aria-expanded={!collapsed}
          aria-controls="navigation"
          onClick={() => setCollapsed(!collapsed)}
        >
          <PanelLeft size={17} />
        </button>
        <label className="client-select">
          <Building2 size={16} className="hidden sm:block" />
          <select
            disabled={!ready}
            aria-label="Filtrar por cliente"
            value={selectedClientId}
            onChange={(e) => {
              const v = e.target.value;
              if (v.startsWith('/')) {
                router.push(v);
                return;
              }
              setSelectedClientId(v);
            }}
          >
            <option value="">Todos os clientes</option>
            {clients
              .filter((c) => c.status !== 'archived' || c.id === selectedClientId)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            <optgroup label="Gerenciar">
              <option value="/clients">Carteira de clientes</option>
              <option value="/preferences">Preferências e conexões</option>
              <option value="/imports">Importações e histórico</option>
            </optgroup>
          </select>
          <ChevronsUpDown size={14} />
        </label>
        <div className="ml-auto flex shrink-0 items-center gap-5">
          <Link href="/mailboxes" prefetch={false} className="worker" data-state={workerOnline}>
            <span className="hidden sm:inline">Motor de envio</span>
            <span className="sm:hidden">Envio</span>
            {workerOnline === 'online'
              ? dryRun
                ? 'Simulação'
                : 'Ativo'
              : workerOnline === 'loading'
                ? 'Verificando'
                : 'Offline'}
          </Link>
          {ecosystemApps.length > 0 && (
            <OverRoiAppSwitcher
              apps={ecosystemApps}
              current={currentSlug}
              label="Apps OverRoi"
              classNames={{
                root: 'relative',
                trigger: 'btn secondary',
                menu: 'absolute right-0 mt-2 w-56 border border-line bg-white p-1 z-40',
                item: 'list-none',
                link: 'flex items-center justify-between px-3 py-2 text-sm hover:bg-soft',
                muted:
                  'flex items-center justify-between px-3 py-2 text-sm font-semibold text-accent bg-soft',
              }}
            />
          )}
        </div>
      </header>
      <main id="conteudo" tabIndex={-1} aria-busy={!ready}>
        {canManage && (plan === 'none' || plan === 'unlinked') && (
          <p className="mb-6 flex flex-wrap items-center justify-between gap-3 border border-rule bg-soft px-4 py-3 text-sm [&:has(+[data-first-steps])]:hidden">
            {plan === 'unlinked'
              ? 'Vincule a conta ao OverRoi ID para usar o seu plano. Até lá, os envios e a IA ficam parados.'
              : 'Sua conta ainda não tem um plano do OverB2B. Os envios e a IA começam quando você assinar.'}
            {plan === 'unlinked' ? (
              <Link className="btn secondary" href="/settings">
                Vincular
              </Link>
            ) : (
              <a className="btn" href={plansUrl} target="_blank" rel="noreferrer">
                Ver planos
              </a>
            )}
          </p>
        )}
        {/* Restore the per-tab filter before any page starts requests for a client. */}
        {ready ? children : <div className="h-8 w-40 bg-soft" aria-hidden />}
      </main>
    </div>
  );
}
