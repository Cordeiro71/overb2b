// node --test apps/web/tests/first-steps-view.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInThisContext } from 'node:vm';
import ts from 'typescript';

function load(name) {
  const path = new URL('../src/lib/' + name + '.ts', import.meta.url);
  const { outputText } = ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const exports = {};
  runInThisContext('(function (exports,require) {' + outputText + '})')(exports, load);
  return exports;
}
const { selectedBox, matchingTest, firstPlanNotice, validateMessage, testRequest } = load('first-steps-view');
const first = { id: '9', verified: true };
const box = { id: '17', verified: true, email: 'teste@example.test' };
const draft = { campaignId: '34', revision: 'r1', mailboxId: '17' };
const data = { boxes: [first, box], clientId: '8', draft, email: 'eu@example.test', member: false };
const now = Date.parse('2026-12-24T12:00:00Z');

test('na retomada usa a caixa do rascunho, sem trocar por outra ao perder acesso', () => {
  assert.equal(selectedBox(data), box);
  assert.equal(selectedBox({ ...data, boxes: [first] }), undefined);
  assert.equal(selectedBox({ ...data, clientId: null }), undefined);
  assert.equal(selectedBox({ ...data, member: true }), undefined);
  assert.equal(selectedBox(data, '9'), first);
});

test('um teste de outra revisão, caixa ou campanha não pode dar a mensagem de sucesso', () => {
  const accepted = { ...draft, state: 'accepted', attempt: 'a1' };
  assert.equal(matchingTest({ ...data, test: accepted }, box), accepted);
  for (const changed of [{ revision: 'r2' }, { campaignId: '35' }, { mailboxId: '9' }])
    assert.equal(matchingTest({ ...data, test: { ...accepted, ...changed } }, box), undefined);
  assert.equal(matchingTest({ ...data, member: true, test: accepted }, box), undefined);
});

test('o pedido de teste não leva destinatário, conteúdo nem lista', () => {
  assert.deepEqual(testRequest(data, box, 'a1', now), {
    action: 'send',
    attempt: 'a1',
    clientId: '8',
    campaignId: '34',
    revision: 'r1',
    mailboxId: '17',
  });
});

test('sem e-mail verificado, com envio em curso, sem permissão ou em carência, não cria pedido', () => {
  for (const changed of [
    { email: null },
    { clientId: null },
    { member: true },
    { test: { state: 'sending' } },
    { boxes: [] },
    { boxes: [{ ...box, verified: false }] },
    { draft: null },
    { retryAt: '2026-12-24T12:01:00Z' },
  ])
    assert.equal(testRequest({ ...data, ...changed }, box, 'a1', now), undefined);
  assert.equal(testRequest(data, first, 'a1', now), undefined);
  assert.equal(testRequest({ ...data, retryAt: '2026-12-24T12:00:00Z' }, box, 'a1', now)?.action, 'send');
});

test('plano sem vaga permite caixa existente, mas sem plano não permite testar nem conectar', () => {
  const plan = { state: 'active', usage: { mailboxes: { used: 1, limit: 1 } } };
  assert.equal(firstPlanNotice(plan, true), null);
  assert.match(firstPlanNotice(plan, false), /em uso/);
  for (const existing of [false, true]) {
    assert.match(firstPlanNotice(null, existing), /conferir/);
    assert.match(firstPlanNotice({ state: 'none' }, existing), /precisa incluir caixas/);
    assert.match(firstPlanNotice({ state: 'unlinked' }, existing), /Vincule/);
    assert.match(
      firstPlanNotice({ state: 'active', usage: { mailboxes: { used: 0, limit: 0 } } }, existing),
      /precisa incluir caixas/,
    );
  }
});

test('o erro indica o campo a corrigir sem substituir a mensagem por um exemplo', () => {
  assert.equal(validateMessage('   ', 'texto')?.field, 'subject');
  assert.equal(validateMessage('a\nb', 'texto')?.field, 'subject');
  assert.equal(validateMessage('a'.repeat(201), 'texto')?.field, 'subject');
  assert.equal(validateMessage('assunto', ' ')?.field, 'body');
  assert.equal(validateMessage('assunto', 'a'.repeat(10_001))?.field, 'body');
  assert.equal(validateMessage('a'.repeat(200), 'a'.repeat(10_000)), undefined);
});
