// node --test apps/worker/tests/first-test-mail.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { simpleParser } from 'mailparser';
import { isFirstTest } from '../dist/first-test-mail.js';

const original = '<overb2b-first.766b412a-d3d7-4fbc-97a3-e8b57d66c249@example.test>';
const marker = 'X-OverB2B-First-Test: 1';
async function ignored(id, extra = marker) {
  const mail = await simpleParser(
    [
      'From: Ana <ana@example.test>',
      'To: contato@outro.test',
      'Subject: [Teste] Proposta',
      'Message-ID: ' + id,
      extra,
      '',
      'Podemos conversar?',
    ].join('\r\n'),
  );
  return isFirstTest(mail);
}

test('exclui o teste original da entrada e do histórico, preserva respostas e mensagens comuns', async () => {
  assert.equal(await ignored(original), true);
  assert.equal(await ignored(original, 'X-OverB2B-First-Test: 0'), false);
  assert.equal(await ignored('<outro@example.test>'), false);
  assert.equal(await ignored(original.replace('@example.test', '@outro.test')), false);
  assert.equal(await ignored('<resposta@example.test>', marker + '\r\nIn-Reply-To: ' + original), false);
  assert.equal(await ignored(original, marker + '\r\nIn-Reply-To: <anterior@example.test>'), false);
});
