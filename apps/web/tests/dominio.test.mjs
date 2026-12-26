// node --test apps/web/tests/dominio.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

function load(path, mocks, globals = {}) {
  const source = readFileSync(new URL('../src/' + path, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    fileName: path,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
    },
  });
  const exports = {};
  runInNewContext(outputText, { exports, require: (id) => mocks[id], ...globals });
  return exports;
}

test('a campanha não consulta caixas de outro cliente e para de aguardar na nota 90 ou no limite', () => {
  const { campaignMailboxUrl, campaignPollInterval } = load('lib/domain-status.ts', {});
  assert.equal(campaignMailboxUrl(''), null);
  assert.equal(campaignMailboxUrl('34'), '/api/mailboxes?clientId=34&includeShared=1');
  const poll = (...mailboxes) => campaignPollInterval({ mailboxes });
  assert.equal(poll(), undefined);
  assert.equal(campaignPollInterval(), undefined);
  assert.equal(poll({ dns_score: 75 }), 30_000);
  assert.equal(poll({ dns_score: 90 }), undefined);
  assert.equal(poll({ dns_score: 75, dns_health: { nextCheckAt: null } }), undefined);
  assert.equal(poll({ dns_score: 100 }, { dns_score: 0 }), 30_000);
});

test('com a aba oculta não há consulta, ao voltar atualiza e desmontar limpa os ouvintes', async () => {
  const listeners = new Map();
  const intervals = new Map();
  const target = {
    addEventListener: (key, callback) => listeners.set(key, callback),
    removeEventListener: (key) => listeners.delete(key),
    hidden: true,
  };
  const requests = [];
  let cleanup;
  const react = {
    useState: () => [undefined, () => {}],
    useCallback: (fn) => fn,
    useRef: (value) => ({ current: value }),
    useEffect: (fn) => { cleanup = fn(); },
  };
  const { useData } = load('lib/data.ts', { react }, {
    document: target, window: target,
    setInterval: (fn, delay) => { intervals.set(delay, fn); return delay; },
    clearInterval: (delay) => intervals.delete(delay),
    fetch: async (url) => {
      requests.push(url);
      return Response.json({ mailboxes: requests.length === 1 ? [] : [{ dns_score: 90 }] });
    },
  });
  const render = () => useData('/mailboxes', {
    every: load('lib/domain-status.ts', {}).campaignPollInterval,
  });
  render();
  assert.equal(intervals.size, 0);
  assert.equal(requests.length, 0);
  target.hidden = false;
  listeners.get('visibilitychange')();
  await new Promise(setImmediate);
  assert.deepEqual(requests, ['/mailboxes']);
  cleanup();
  assert.equal(render().data.mailboxes.length, 0);
  assert.equal(intervals.size, 0);
  listeners.get('focus')();
  assert.equal(requests.length, 2);
  await new Promise(setImmediate);
  cleanup();
  assert.equal(render().data.mailboxes[0].dns_score, 90);
  cleanup();
  assert.equal(listeners.size, 0);
});

test('nova campanha distingue seleção, falta de caixa, acesso e domínio pendente', () => {
  const scope = { selectedClientId: '', canManage: true, clients: [] };
  const domain = load('lib/domain-status.ts', {});
  const mocks = {
    react: React, 'react/jsx-runtime': jsx,
    'lucide-react': { ArrowLeft: () => null },
    'next/link': { default: 'a' }, 'next/navigation': { useRouter: () => ({}) },
    '@/components/ClientContext': { useClientScope: () => scope },
    '@/components/ui': { MxBadge: () => null, MailboxStatusBadge: () => null },
    '@/lib/domain-status': domain,
  };
  const mailboxes = [];
  mocks['@/components/DomainCheck'] = load('components/DomainCheck.tsx', mocks);
  mocks['@/lib/data'] = {
    useData(url, options) {
      assert.equal(url, domain.campaignMailboxUrl(scope.selectedClientId));
      assert.equal(options.every, domain.campaignPollInterval);
      return { data: { mailboxes } };
    },
  };
  const page = load('app/(app)/campaigns/new/page.tsx', mocks).default;
  const render = () => renderToStaticMarkup(React.createElement(page));
  assert.match(render(), /Escolha o cliente/);
  assert.doesNotMatch(render(), /Conectar caixa/);
  scope.selectedClientId = '31';
  assert.match(render(), /mailboxes\?connect=1&amp;clientId=31/);
  scope.canManage = false;
  assert.doesNotMatch(render(), /Conectar caixa/);
  mailboxes.push({ id: '1', status: 'warming', dns_score: 40, dns_checked_at: '2026-12-26T14:00:00Z' });
  assert.match(render(), /Domínio pendente/);
  assert.match(render(), /Última verificação/);
  mailboxes[0].dns_score = 90;
  assert.match(render(), /Domínio verificado/);
  assert.match(render(), /disabled/);
});
