'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity,
  Building2,
  Flame,
  Inbox,
  LayoutDashboard,
  LogOut,
  Mail,
  Send,
  Settings,
  ShieldCheck,
  Users,
  Workflow,
  Zap,
} from 'lucide-react';
import { OverRoiAppSwitcher, type OverRoiApp } from '@overroi/id-sdk/react';
import { useClientScope } from './ClientContext';

interface AppShellProps {
  user: {
    name: string;
    email: string;
    organizationName: string;
    linkedToOverRoi?: boolean;
  };
  children: React.ReactNode;
}

const NAV_ITEMS = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/automations', label: 'Fluxos & Sequências', icon: Workflow },
  { href: '/unibox', label: 'Unibox IA', icon: Inbox },
  { href: '/campaigns', label: 'Campanhas Rápidas', icon: Send },
  { href: '/leads', label: 'Leads & MX', icon: Users },
  { href: '/mailboxes', label: 'Caixas & DNS', icon: Mail },
  { href: '/warmup', label: 'Warmup', icon: Flame },
  { href: '/clients', label: 'Clientes', icon: Building2 },
  { href: '/settings', label: 'Configurações', icon: Settings },
];

export function AppShell({ user, children }: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { clients, selectedClientId, setSelectedClientId } = useClientScope();
  const [workerOnline, setWorkerOnline] = useState<'loading' | 'online' | 'offline'>('loading');
  const [dryRun, setDryRun] = useState(false);
  const [ecosystemApps, setEcosystemApps] = useState<OverRoiApp[]>([]);
  const [currentSlug, setCurrentSlug] = useState('overb2b');

  useEffect(() => {
    let active = true;
    const check = async () => {
      try {
        const res = await fetch('/api/health');
        if (!res.ok) return;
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
    fetch('/api/overroi/apps')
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
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
    router.refresh();
  }

  return (
    <div className="flex min-h-screen bg-slate-50">
      {/* Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 flex w-64 flex-col bg-[#0B1120] text-slate-200">
        <div className="flex h-16 items-center gap-2.5 border-b border-slate-800/80 px-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm shadow-indigo-500/30">
            <Zap className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-base font-bold tracking-tight text-white">OverB2B</span>
              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-indigo-300">
                OverRoi
              </span>
            </div>
            <div className="text-[11px] font-medium text-slate-400">Outbound &amp; Warmup OS</div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                  active
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        {/* Worker Live Health Pill + User Identity */}
        <div className="border-t border-slate-800/80 p-4 space-y-3">
          <div className="flex items-center justify-between rounded-lg bg-slate-900/90 px-3 py-2 text-xs">
            <div className="flex items-center gap-2">
              <Activity className="h-3.5 w-3.5 text-slate-400" />
              <span className="text-slate-300">Motor Worker</span>
            </div>
            <span
              className={`inline-flex items-center gap-1.5 font-medium ${
                workerOnline === 'online'
                  ? 'text-emerald-400'
                  : workerOnline === 'loading'
                    ? 'text-slate-400'
                    : 'text-amber-400'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  workerOnline === 'online'
                    ? 'bg-emerald-400'
                    : workerOnline === 'loading'
                      ? 'bg-slate-500'
                      : 'bg-amber-400'
                }`}
              />
              {workerOnline === 'online'
                ? dryRun
                  ? 'Simulação'
                  : 'Ativo'
                : workerOnline === 'loading'
                  ? '...'
                  : 'Offline'}
            </span>
          </div>

          <div className="flex items-center justify-between">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <p className="truncate text-xs font-semibold text-white">{user.name}</p>
                {user.linkedToOverRoi && (
                  <span title="Identidade vinculada ao OverRoi ID">
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  </span>
                )}
              </div>
              <p className="truncate text-[11px] text-slate-400">{user.organizationName}</p>
            </div>
            <button
              onClick={handleLogout}
              title="Sair"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main content area */}
      <div className="flex flex-1 flex-col pl-64">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-slate-200 bg-white/90 px-8 backdrop-blur-sm">
          <div className="flex items-center gap-3">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Escopo:
            </span>
            <select
              value={selectedClientId}
              onChange={(e) => setSelectedClientId(e.target.value)}
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-medium text-slate-800 focus:border-indigo-500 focus:bg-white focus:outline-none"
            >
              <option value="">Todos os clientes (Agência)</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-3">
            {ecosystemApps.length > 0 && (
              <OverRoiAppSwitcher
                apps={ecosystemApps}
                current={currentSlug}
                label="Apps OverRoi"
                classNames={{
                  root: 'relative',
                  trigger:
                    'inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer',
                  menu:
                    'absolute right-0 mt-2 w-56 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg z-40',
                  item: 'list-none',
                  link:
                    'flex items-center justify-between rounded-lg px-3 py-2 text-xs font-medium text-slate-700 hover:bg-indigo-50 hover:text-indigo-700',
                  muted:
                    'flex items-center justify-between rounded-lg px-3 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50/70',
                }}
              />
            )}
            <Link
              href="/automations?new=1"
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700"
            >
              <Workflow className="h-3.5 w-3.5" />
              Novo Fluxo Visual
            </Link>
          </div>
        </header>

        <main className="flex-1 p-8">{children}</main>
      </div>
    </div>
  );
}
