'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Every round trip to the server costs a noticeable wait. Screens show what is already in memory
 * and check for news in the background, and the menu loads a destination before the click.
 */
type Entry = { data: unknown; at: number };
const store = new Map<string, Entry>();
const running = new Map<string, Promise<unknown>>();
const listeners = new Map<string, Set<() => void>>();
const MAX_AGE = 10 * 60_000;
const FRESH = 4_000;
const LIMIT = 80;

export class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function clearData() {
  store.clear();
  running.clear();
}

const cached = (url: string) => {
  const entry = store.get(url);
  // What is on screen stays there, even old. The next check replaces it.
  return entry && (listeners.has(url) || Date.now() - entry.at < MAX_AGE) ? entry : undefined;
};

function save(url: string, data: unknown) {
  store.delete(url);
  store.set(url, { data, at: Date.now() });
  if (store.size > LIMIT)
    for (const old of store.keys())
      if (!listeners.has(old) && old !== url) {
        store.delete(old);
        break;
      }
  listeners.get(url)?.forEach((notify) => notify());
}

async function fetchJson(url: string, priority?: 'low'): Promise<unknown> {
  const res = await fetch(url, { priority });
  const body = await res.json().catch(() => null);
  if (res.status === 401) {
    clearData();
    window.location.assign('/login');
  }
  if (!res.ok)
    throw new RequestError(
      (res.status < 500 && body?.error) || 'Falha ao consultar os dados. Tente novamente.',
      res.status,
    );
  return body;
}

function request(url: string, priority?: 'low'): Promise<unknown> {
  const active = running.get(url);
  if (active) return active;
  const job: Promise<unknown> = fetchJson(url, priority).then((body) => {
    // A newer request replaced this one. Its answer is the one that counts.
    if (running.get(url) === job) save(url, body);
    return body;
  });
  running.set(url, job);
  const end = () => {
    if (running.get(url) === job) running.delete(url);
  };
  job.then(end, end);
  return job;
}

/** Loads a screen before it is opened. Failures are silent, the screen itself reports them. */
export async function warmData(urls: string[]) {
  for (const url of urls) {
    const entry = cached(url);
    if (entry && Date.now() - entry.at < 45_000) continue;
    await request(url, 'low').catch(() => {});
  }
}

export function useData<T>(url: string | null, options: { every?: number } = {}) {
  const { every } = options;
  const [, render] = useState(0);
  const [failure, setFailure] = useState<{ url: string; message: string }>();
  const current = useRef(url);
  current.current = url;

  const reload = useCallback(async () => {
    const target = current.current;
    if (!target) return;
    // A change was just made. An answer that left before it would bring the old state back.
    running.delete(target);
    try {
      await request(target);
      setFailure(undefined);
    } catch (e) {
      setFailure({ url: target, message: (e as Error).message });
    }
  }, []);

  useEffect(() => {
    if (!url) return;
    const notify = () => render((n) => n + 1);
    const group = listeners.get(url) || new Set();
    group.add(notify);
    listeners.set(url, group);
    const check = (age: number) => {
      const entry = store.get(url);
      // A hidden tab stops polling, but never stays without its first answer.
      if ((document.hidden && entry) || (entry && Date.now() - entry.at < age)) return;
      request(url).then(
        () => setFailure(undefined),
        (e: Error) => setFailure({ url, message: e.message }),
      );
    };
    // The answer may have arrived after the render and before this subscription.
    if (store.has(url)) notify();
    check(FRESH);
    const focus = () => check(20_000);
    window.addEventListener('focus', focus);
    document.addEventListener('visibilitychange', focus);
    const timer = every ? setInterval(() => check(every - 1000), every) : undefined;
    return () => {
      group.delete(notify);
      if (!group.size) listeners.delete(url);
      window.removeEventListener('focus', focus);
      document.removeEventListener('visibilitychange', focus);
      clearInterval(timer);
    };
  }, [url, every]);

  const data = url ? (cached(url)?.data as T | undefined) : undefined;
  return {
    data,
    // With data on screen, a failed background check is not worth an interruption.
    error: !data && failure?.url === url ? failure?.message : undefined,
    reload,
    update: useCallback((change: (value: T) => T) => {
      const target = current.current;
      const entry = target && store.get(target);
      if (target && entry) save(target, change(entry.data as T));
    }, []),
  };
}

/** Waits for a pause in typing. */
export function useSettled<T>(value: T, delay = 300): T {
  const [settled, settle] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => settle(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

/** Sends a change and returns a message ready to show when it fails. */
export async function send<T = Record<string, unknown>>(
  url: string,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  body?: unknown,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new RequestError('Falha de conexão. Tente novamente.', 0);
  }
  const data = await res.json().catch(() => null);
  if (res.status === 401) {
    clearData();
    window.location.assign('/login');
  }
  if (!res.ok)
    throw new RequestError(data?.error || 'Não foi possível concluir. Tente novamente.', res.status);
  return data as T;
}

const query = (path: string, client: string, name = 'clientId') =>
  path + (client ? (path.includes('?') ? '&' : '?') + name + '=' + client : '');
/** One address per screen, shared by the screen and by the menu that prepares it. */
export const sources = {
  today: (client: string) => '/api/today?clientId=' + client,
  inbox: (client: string) => query('/api/unibox?category=replies', client),
  campaigns: (client: string) => query('/api/campaigns', client),
  dashboard: (client: string, days = 30) => query('/api/dashboard?days=' + days, client),
  mailboxes: (client: string) => query('/api/mailboxes', client),
  commercial: (client: string, view = '') => '/api/commercial?client=' + client + '&view=' + view,
};
