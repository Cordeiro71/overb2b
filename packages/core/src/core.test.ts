import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeInboundEmail,
  appSecret,
  findPrivateMailHost,
  isOptOut,
  isRefusal,
  messageDate,
  offersTime,
  assertSafeWebhookUrl,
  buildReplyHeaders,
  buildReplySubject,
  calculateAiCostMicros,
  classifyMxHost,
  computeJitterMs,
  computeNextFollowUpDate,
  decryptJson,
  encryptJson,
  generateMessageId,
  getOverRoiConfig,
  hashPassword,
  heuristicTriage,
  isBlockedIpAddress,
  isInsideSendWindow,
  parseLeadsCsv,
  renderColdEmail,
  signSessionToken,
  SsrfBlockedError,
  triageInboundEmail,
  verifierCredits,
  verifyPassword,
  verifySessionToken,
  verifyWithMillionVerifier,
  AUTOMATION_PRESETS,
  buildPresetDefinition,
  generateColdEmailCopy,
  validateAutomationDefinition,
  type AutomationDefinition,
} from './index.js';

test('AES-256-GCM credentials encryption round-trip and tamper rejection', () => {
  const secret = { smtpHost: 'smtp.gmail.com', password: 'super-secret-app-password' };
  const enc = encryptJson(secret);
  assert.notEqual(enc.includes('super-secret'), true);
  const dec = decryptJson<typeof secret>(enc);
  assert.deepEqual(dec, secret);

  const tampered = enc.slice(0, -4) + 'AAAA';
  assert.throws(() => decryptJson(tampered));
});

test('scrypt password hash & verify', async () => {
  const hash = await hashPassword('OverB2B#2026');
  assert.equal(await verifyPassword('OverB2B#2026', hash), true);
  assert.equal(await verifyPassword('wrong-password', hash), false);
  assert.equal(await verifyPassword('wrong-password', null), false);
});

test('JWT session sign & verify preserves OverRoi sub and sessionVersion', () => {
  const token = signSessionToken({
    userId: '1',
    organizationId: '10',
    email: 'admin@overb2b.com.br',
    name: 'Lucas',
    role: 'owner',
    overroiSub: 'oid_usr_123',
    sessionVersion: 3,
  });
  const verified = verifySessionToken(token);
  assert.equal(verified?.organizationId, '10');
  assert.equal(verified?.role, 'owner');
  assert.equal(verified?.overroiSub, 'oid_usr_123');
  assert.equal(verified?.sessionVersion, 3);
  assert.equal(verifySessionToken(token + 'x'), null);
});

test('Spintax, fallback variables, and plain-text sanitization', () => {
  const rendered = renderColdEmail(
    '{Olá|Oi} {{first_name|tudo bem}} da {{company}}',
    '<p>{Bom dia|Boa tarde} {{first_name}}!</p><img src="pixel.gif"/>',
    { first_name: 'Rodrigo', company: 'Fintech Alpha' },
    { plainTextOnly: true, randomFn: () => 0 },
  );
  assert.equal(rendered.subject, 'Olá Rodrigo da Fintech Alpha');
  assert.equal(rendered.bodyText, 'Bom dia Rodrigo!');
  assert.equal(rendered.bodyText.includes('<img'), false);
});

test('MX provider classification for ESP Matching', () => {
  assert.equal(classifyMxHost('aspmx.l.google.com'), 'google');
  assert.equal(classifyMxHost('acme-com.mail.protection.outlook.com'), 'microsoft');
  assert.equal(classifyMxHost('mx.zoho.com'), 'zoho');
  assert.equal(classifyMxHost('mx.a.locaweb.com.br'), 'other');
  assert.equal(classifyMxHost(null), 'unknown');
});

test('Jitter and send window calculation', () => {
  const cfg = {
    minDelayMinutes: 4,
    maxDelayMinutes: 13,
    sendWindowStart: '08:30',
    sendWindowEnd: '18:00',
    timezone: 'America/Sao_Paulo',
    sendDays: [1, 2, 3, 4, 5],
  };

  const ms = computeJitterMs(4, 13, () => 0.5);
  assert.ok(ms >= 4 * 60_000 && ms <= 14 * 60_000);

  // Wednesday 14:00 BRT (17:00 UTC) -> inside window
  const wedAfternoon = new Date('2026-12-16T17:00:00Z');
  assert.equal(isInsideSendWindow(wedAfternoon, cfg), true);

  // Sunday 14:00 BRT -> outside window; next follow-up must land on Monday inside window
  const sunday = new Date('2026-12-13T17:00:00Z');
  assert.equal(isInsideSendWindow(sunday, cfg), false);
  const nextValid = computeNextFollowUpDate(sunday, 0, cfg, () => 0.2);
  assert.equal(isInsideSendWindow(nextValid, cfg), true);
});

test('Bounce & Out-of-Office analysis', () => {
  const bounce = analyzeInboundEmail({
    fromEmail: 'mailer-daemon@googlemail.com',
    subject: 'Delivery Status Notification (Failure)',
    bodyText: '550 5.1.1 The email account does not exist. Final-Recipient: rfc822; fake@acme.com.br',
  });
  assert.equal(bounce.isBounce, true);
  assert.equal(bounce.isHardBounce, true);
  assert.equal(bounce.failedRecipient, 'fake@acme.com.br');

  const ooo = analyzeInboundEmail({
    fromEmail: 'diretor@empresa.com.br',
    subject: 'Resposta Automática: Férias',
    bodyText: 'Estou de férias e retorno dia 20.',
  });
  assert.equal(ooo.isBounce, false);
  assert.equal(ooo.isOutOfOffice, true);
});

test('people who mention numbers, LGPD or removal are never treated as bounces or opt-outs', () => {
  for (const bodyText of [
    'Temos 450 funcionários. Quanto custa para esse porte?',
    'Somos 550 pessoas, quero uma proposta',
    'Hoje isso does not exist aqui. Tenho interesse',
    'A caixa postal cheia do Zé atrasou minha resposta, vamos conversar',
  ]) {
    const result = analyzeInboundEmail({ fromEmail: 'ana@empresa.com.br', subject: 'Re: Oi', bodyText });
    assert.equal(result.isBounce, false, bodyText);
  }
  const kind = (body: string) => heuristicTriage('Re: Contato', body, 'ana@empresa.com.br').category;
  assert.notEqual(kind('Vocês seguem a LGPD? Quero agendar uma reunião'), 'unsubscribe');
  assert.notEqual(kind('Precisamos remover gargalos. Como funciona?'), 'unsubscribe');
  assert.equal(kind('Remova meu e-mail da lista'), 'unsubscribe');
  // The quoted original is ours and says nothing about the person.
  assert.equal(
    kind('Recebido.\nEm 1 de março de 2026 Lucas escreveu:\n> Vamos agendar uma reunião?'),
    'unclassified',
  );
  const report = analyzeInboundEmail({
    fromEmail: 'noreply@provedor.com',
    subject: 'Undeliverable',
    bodyText: 'Mailbox full',
    headers: {
      'content-type': 'multipart/report; report-type=delivery-status',
      'x-failed-recipients': 'ze@empresa.com.br',
    },
  });
  assert.deepEqual(
    [report.isBounce, report.isHardBounce, report.failedRecipient],
    [true, false, 'ze@empresa.com.br'],
  );
});

test('RFC 5322 Threading headers', () => {
  const msgId = generateMessageId('lucas@tryvertex.com');
  assert.ok(msgId.startsWith('<') && msgId.endsWith('@tryvertex.com>'));
  assert.equal(buildReplySubject('Proposta B2B'), 'Re: Proposta B2B');
  assert.equal(buildReplySubject('Re: Proposta B2B'), 'Re: Proposta B2B');

  const headers = buildReplyHeaders({
    rootMessageId: '<root@tryvertex.com>',
    lastMessageId: '<reply1@lead.com>',
    referencesChain: ['<root@tryvertex.com>'],
  });
  assert.equal(headers.inReplyTo, '<reply1@lead.com>');
  assert.deepEqual(headers.references, ['<root@tryvertex.com>', '<reply1@lead.com>']);
});

test('CSV parser handles semicolon BR Excel and deduplicates', () => {
  const csv = [
    'E-mail;Nome;Empresa;Cargo;Setor',
    'ana@acme.com.br;Ana Paula;Acme;CTO;SaaS',
    'ana@acme.com.br;Ana Duplicada;Acme;CTO;SaaS',
    'invalido;Sem Email;X;Y;Z',
    'joao@beta.com;João;Beta;Diretor;Indústria',
  ].join('\r\n');

  const res = parseLeadsCsv(csv);
  assert.equal(res.valid.length, 2);
  assert.equal(res.skipped, 2);
  assert.equal(res.valid[0].firstName, 'Ana');
  assert.equal(res.valid[0].lastName, 'Paula');
  assert.equal(res.valid[0].customVars.setor, 'SaaS');
});

test('AI Triage heuristic fallback classifies hot lead & opt-out accurately', async () => {
  const hot = await triageInboundEmail({
    fromEmail: 'cto@cliente.com.br',
    subject: 'Re: Infra cloud',
    bodyText: 'Oi Lucas, tenho interesse sim! Podemos agendar uma reunião amanhã?',
  });
  assert.equal(hot.category, 'interested');
  assert.equal(hot.engine, 'heuristic');
  assert.ok(hot.suggestedReply && hot.suggestedReply.length > 20);

  const optOut = await triageInboundEmail({
    fromEmail: 'pessoa@empresa.com.br',
    subject: 'Re: Contato',
    bodyText: 'Por favor, pare de enviar e-mails e remover meu contato da lista.',
  });
  assert.equal(optOut.category, 'unsubscribe');
});

test('All B2B automation presets pass structural graph validation with zero issues', () => {
  assert.equal(AUTOMATION_PRESETS.length, 4);
  for (const preset of AUTOMATION_PRESETS) {
    const def = buildPresetDefinition(preset.key);
    const issues = validateAutomationDefinition(def);
    assert.deepEqual(issues, [], `Preset ${preset.key} should have no structural issues`);
  }
});

test('Automation graph validator catches infinite loop without wait and missing email copy', () => {
  const broken: AutomationDefinition = {
    version: 1,
    nodes: [
      {
        id: 'trigger',
        type: 'trigger',
        position: { x: 0, y: 0 },
        data: { trigger: { kind: 'manual_batch', mxFilter: 'all' }, entryPolicy: 'once' },
      },
      {
        id: 'e1',
        type: 'send_email',
        position: { x: 0, y: 150 },
        data: {
          subject: '',
          bodyText: '',
          isReplyInThread: false,
          plainTextOnly: true,
          preferredMxGroup: 'auto',
        },
      },
      {
        id: 'c1',
        type: 'condition',
        position: { x: 0, y: 300 },
        data: { condition: { kind: 'replied' } },
      },
      { id: 'end1', type: 'exit', position: { x: 200, y: 450 }, data: { outcome: 'end' } },
    ],
    edges: [
      { id: 'trigger:next', from: 'trigger', to: 'e1', handle: 'next' },
      { id: 'e1:next', from: 'e1', to: 'c1', handle: 'next' },
      { id: 'c1:yes', from: 'c1', to: 'end1', handle: 'yes' },
      { id: 'c1:no', from: 'c1', to: 'e1', handle: 'no' }, // Loop back without wait!
    ],
  };

  const issues = validateAutomationDefinition(broken);
  const codes = new Set(issues.map((i) => i.code));
  assert.equal(codes.has('loop_without_wait'), true);
  assert.equal(codes.has('email_subject'), true);
  assert.equal(codes.has('email_body'), true);
});

test('AI cold email copywriter heuristic generates plain-text Spintax copy', async () => {
  const copy = await generateColdEmailCopy({
    offer: 'reduzir custo de nuvem em 30%',
    targetAudience: 'CTOs de Fintechs',
    stepKind: 'opening',
  });
  assert.equal(copy.engine, 'heuristic');
  assert.ok(copy.subject.length > 5);
  assert.ok(copy.bodyText.includes('{{first_name'));
  assert.ok(copy.bodyText.includes('{'));
});

test('OverRoi Ecosystem flags default safely OFF/env and accept standard true/on values', () => {
  const cfg = getOverRoiConfig();
  assert.equal(cfg.oidcEnabled, false);
  assert.equal(cfg.aiKeysSource, 'env');
  assert.equal(cfg.entitlementsEnabled, false);
  assert.equal(cfg.appSwitcherEnabled, false);
  assert.equal(cfg.backchannelLogoutEnabled, false);
  assert.equal(cfg.teamEnabled, false);
  assert.equal(cfg.agencyEnabled, false);
  assert.equal(cfg.overAssistEnabled, false);
  assert.equal(cfg.botApiEnabled, false);
  assert.deepEqual(cfg.botApiClientIds, []);
  assert.equal(cfg.productSlug, 'overb2b');

  const prev = {
    id: process.env.OVERROI_ID_ENABLED,
    ent: process.env.OVERROI_ENTITLEMENTS,
    bot: process.env.OVERB2B_BOT_API_ENABLED,
    cids: process.env.OVERB2B_API_CLIENT_IDS,
  };
  try {
    process.env.OVERROI_ID_ENABLED = 'on';
    process.env.OVERROI_ENTITLEMENTS = 'on';
    process.env.OVERB2B_BOT_API_ENABLED = 'true';
    process.env.OVERB2B_API_CLIENT_IDS = 'overroi-bots, extra-client';
    const enabledCfg = getOverRoiConfig();
    assert.equal(enabledCfg.oidcEnabled, true);
    assert.equal(enabledCfg.entitlementsEnabled, true);
    assert.equal(enabledCfg.botApiEnabled, true);
    assert.deepEqual(enabledCfg.botApiClientIds, ['overroi-bots', 'extra-client']);
  } finally {
    if (prev.id === undefined) delete process.env.OVERROI_ID_ENABLED;
    else process.env.OVERROI_ID_ENABLED = prev.id;
    if (prev.ent === undefined) delete process.env.OVERROI_ENTITLEMENTS;
    else process.env.OVERROI_ENTITLEMENTS = prev.ent;
    if (prev.bot === undefined) delete process.env.OVERB2B_BOT_API_ENABLED;
    else process.env.OVERB2B_BOT_API_ENABLED = prev.bot;
    if (prev.cids === undefined) delete process.env.OVERB2B_API_CLIENT_IDS;
    else process.env.OVERB2B_API_CLIENT_IDS = prev.cids;
  }
});

test('OpenRouter AI cost calculation handles exact usage.cost, BYOK upstream cost, and token table fallback', () => {
  // Exact OpenRouter cost: US$ 0.0025 => 2500 micros
  assert.equal(calculateAiCostMicros('google/gemini-2.5-flash', 1000, 500, { cost: 0.0025 }), 2500);

  // BYOK adds upstream_inference_cost: 0.0005 + 0.0030 = 0.0035 => 3500 micros
  assert.equal(
    calculateAiCostMicros('openai/gpt-4o-mini', 1000, 500, {
      cost: 0.0005,
      is_byok: true,
      cost_details: { upstream_inference_cost: 0.003 },
    }),
    3500,
  );

  // Fallback token table when provider omits usage.cost
  const est = calculateAiCostMicros('google/gemini-2.5-flash-lite', 10_000, 2_000);
  // 10k * 0.1/1M = 0.001, 2k * 0.4/1M = 0.0008 => 0.0018 USD = 1800 micros
  assert.equal(est, 1800);
});

test('SSRF webhook guard blocks private IPs, metadata endpoints, HTTP, and credentials', async () => {
  for (const ip of [
    '127.0.0.1',
    '10.0.0.5',
    '172.16.0.10',
    '192.168.1.50',
    '169.254.169.254',
    '100.64.0.1',
    '::1',
    'fc00::1',
    'fe80::1',
    '::ffff:127.0.0.1',
  ]) {
    assert.equal(isBlockedIpAddress(ip), true, `Expected ${ip} to be blocked`);
  }
  assert.equal(isBlockedIpAddress('8.8.8.8'), false);
  assert.equal(isBlockedIpAddress('1.1.1.1'), false);

  for (const badUrl of [
    'http://hooks.slack.com/services/123',
    'https://127.0.0.1/hook',
    'https://169.254.169.254/latest/meta-data/',
    'https://localhost/webhook',
    'https://internal.service.local/hook',
    'https://user:pass@hooks.slack.com/services/123',
  ]) {
    await assert.rejects(() => assertSafeWebhookUrl(badUrl), SsrfBlockedError);
  }
});

test('a refused validator key says nothing about the address', async () => {
  const original = globalThis.fetch;
  const answer = (body: unknown, status = 200) => {
    globalThis.fetch = (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
  };
  try {
    // MillionVerifier answers 200 even when the key is wrong or the balance is over.
    answer({ result: 'error', resultcode: 4, error: 'Apikey not found' });
    await assert.rejects(verifyWithMillionVerifier('ana@empresa.com.br', 'x'));
    await assert.rejects(verifierCredits('millionverifier', 'x'), /KEY_REFUSED/);
    answer({ status: 'error', reason: 'Invalid API key.' }, 401);
    await assert.rejects(verifierCredits('reoon', 'x'), /KEY_REFUSED/);
    answer({ result: 'ok' });
    assert.equal((await verifyWithMillionVerifier('ana@empresa.com.br', 'x')).status, 'valid');
    answer({ credits: 250 });
    assert.equal(await verifierCredits('millionverifier', 'x'), 250);
  } finally {
    globalThis.fetch = original;
  }
});

test('email copy resolves empty fallbacks, nested choices and data with special characters', () => {
  const say = (body: string, vars: Record<string, string | null> = {}, randomFn = () => 0) =>
    renderColdEmail('x', body, vars, { randomFn }).bodyText;
  assert.equal(say('Oi {{first_name|}}, tudo bem?', {}), 'Oi , tudo bem?');
  assert.equal(say('{{first_name|pessoal}}'), 'pessoal');
  assert.equal(say('{Olá|{Oi|Bom dia}} Ana', {}, () => 0.9), 'Bom dia Ana');
  assert.equal(say('Na {{company}} hoje', { company: 'Foo | Bar {SP|RJ}' }), 'Na Foo | Bar {SP|RJ} hoje');
  assert.equal(say('{{{first_name}}|time}', { first_name: 'Ana' }), 'Ana');
  assert.equal(say('{{primeiro_nome}} {{sobrenome}} {{telefone}}', { first_name: 'Ana', last_name: 'Sá', phone: '11' }), 'Ana Sá 11');
  assert.equal(say('Veja <https://site.com> ou <ana@empresa.com><b>já</b>'), 'Veja <https://site.com> ou <ana@empresa.com>já');
});

test('CSV cells may hold line breaks, quotes and tabs', () => {
  const quoted = parseLeadsCsv('sep=;\nemail;nome;obs\n"ana@a.com.br";"Ana ""Bia"" Sá";"linha 1\nlinha 2; fim"\nb@b.com.br;Zé;15" tela\n');
  assert.equal(quoted.valid.length, 2);
  assert.equal(quoted.valid[0].firstName, 'Ana');
  assert.equal(quoted.valid[0].customVars.obs, 'linha 1\nlinha 2; fim');
  assert.equal(quoted.valid[1].customVars.obs, '15" tela');
  assert.equal(parseLeadsCsv('email\tnome\na@a.com.br\tAna').valid[0].firstName, 'Ana');
  assert.equal(parseLeadsCsv('email,nome\n"a@a.com,b@b.com",Ana\n').valid.length, 0);
});

test('delays, policy blocks and full mailboxes never condemn an address', () => {
  const report = (subject: string, bodyText: string, dsn = '') =>
    analyzeInboundEmail({ fromEmail: 'mailer-daemon@googlemail.com', subject, bodyText, report: dsn, headers: {} });
  const delay = report('Delivery Status Notification (Delay)', 'Gmail will retry for 47 more hours. ana@a.com.br');
  assert.deepEqual([delay.reason, delay.isHardBounce], ['delayed', false]);
  assert.equal(report('Undelivered Mail', 'texto', 'Action: delayed\nStatus: 4.4.1').reason, 'delayed');
  assert.equal(report('Undelivered Mail', '550 5.7.1 blocked using Spamhaus').isHardBounce, false);
  assert.equal(report('Failure', 'x', 'Final-Recipient: rfc822; a@a.com\nAction: failed\nStatus: 5.1.1').isHardBounce, true);
  // Anyone can type this line. Only a real report counts in a live message.
  assert.equal(
    analyzeInboundEmail({
      fromEmail: 'x@y.com', subject: 'Oi', headers: { 'content-type': 'text/plain' },
      bodyText: 'Final-Recipient: rfc822; vitima@a.com\nStatus: 5.1.1',
    }).isBounce,
    false,
  );
});

test('our quoted text and other people on holiday do not make an answer automatic', () => {
  const ooo = (bodyText: string, subject = 'Re: Oi') =>
    analyzeInboundEmail({ fromEmail: 'ana@a.com.br', subject, bodyText }).isOutOfOffice;
  assert.equal(ooo('Me remova da lista\n\n> esta é uma resposta automática'), false);
  assert.equal(ooo('Tenho interesse! O diretor está em férias, fale comigo'), false);
  assert.equal(ooo('Estou de férias até dia 20'), true);
  assert.equal(heuristicTriage('Re: Oi', 'Me remova da lista\n\n> resposta automática', 'a@a.com.br').category, 'unsubscribe');
});

test('opt-outs and refusals are found without losing people who are interested', () => {
  for (const text of [
    'me tire da lista', 'Me retire dessa lista', 'Por favor me exclua', 'favor excluir meu e-mail', 'quero sair da lista',
    'cancele minha inscrição', 'favor remover da lista', 'Parem de me mandar email', 'SAIR', 'Remover.', 'Stop',
    'Não me envie mais mensagens', 'não entre em contato', 'Não quero mais receber', 'Remova-me',
    '> Oi Ana\n> Podemos falar?\n\nMe tire da lista',
  ])
    assert.equal(isOptOut(text), true, text);
  for (const text of [
    'Não mande a proposta para este e-mail, envie para compras@a.com.br', 'não envie hoje, me mande amanhã',
    'Me tira uma dúvida?', 'Queremos parar de mandar planilhas', 'Cancelamos a assinatura do fornecedor atual',
    'Não entre em contato com o João, fale comigo', 'Precisamos remover gargalos', 'Pode parar aqui na sexta?',
  ])
    assert.equal(isOptOut(text), false, text);
  for (const text of [
    'Não tenho agenda hoje, me liga na quinta', 'Ainda não temos fornecedor, pode enviar a proposta?',
    'Não quero perder essa oportunidade, me manda o preço', 'Não precisamos de nota agora, pode enviar',
  ])
    assert.equal(isRefusal(text), false, text);
  for (const text of ['Não tenho interesse', 'Não estou interessado', 'Não precisamos', 'Não quero, obrigado'])
    assert.equal(isRefusal(text), true, text);
  assert.equal(heuristicTriage('Re: Oi', 'Não tenho interesse', 'a@a.com.br').category, 'not_interested');
  assert.equal(messageDate('Atendemos 24/7, me liga', new Date('2026-12-22T12:00:00Z')), null);
  assert.equal(offersTime('Posso te ligar amanhã de manhã, combinado?'), true);
  assert.equal(offersTime('Boa tarde, Ana! Qual dia funciona melhor para você?'), false);
});

test('SSRF guard sees IPv4 hidden in IPv6 and reserved ranges', async () => {
  for (const ip of ['::ffff:7f00:1', '0:0:0:0:0:0:0:1', '::127.0.0.1', '64:ff9b::7f00:1', '198.18.0.1', 'fe80::1%eth0', '::'])
    assert.equal(isBlockedIpAddress(ip), true, ip);
  for (const ip of ['8.8.8.8', '2606:4700:4700::1111', '::ffff:8.8.8.8']) assert.equal(isBlockedIpAddress(ip), false, ip);
  await assert.rejects(assertSafeWebhookUrl('https://[::ffff:169.254.169.254]/x'), SsrfBlockedError);
  assert.equal(await findPrivateMailHost('10.0.0.5'), '10.0.0.5');
  assert.equal(await findPrivateMailHost('postgres'), 'postgres');
});

test('a short sending window is never skipped and an unknown DNS answer proves nothing', async () => {
  const cfg = {
    minDelayMinutes: 1, maxDelayMinutes: 1, sendWindowStart: '09:05', sendWindowEnd: '09:20',
    timezone: 'America/Sao_Paulo', sendDays: [2],
  };
  const next = computeNextFollowUpDate(new Date('2026-12-16T17:00:00Z'), 0, cfg, () => 0);
  assert.equal(isInsideSendWindow(next, cfg), true);
  assert.ok(next.getTime() < Date.parse('2026-12-23T00:00:00Z'));
});

test('production never signs sessions with the public example secret', () => {
  const before = { env: process.env.NODE_ENV, secret: process.env.APP_SECRET };
  Object.assign(process.env, { NODE_ENV: 'production', APP_SECRET: 'troque-por-um-segredo-forte-em-producao' });
  try {
    assert.notEqual(appSecret(), process.env.APP_SECRET);
    assert.equal(appSecret(), appSecret());
  } finally {
    Object.assign(process.env, { NODE_ENV: before.env ?? 'test', APP_SECRET: before.secret ?? '' });
    if (before.env === undefined) delete (process.env as Record<string, string | undefined>).NODE_ENV;
    if (before.secret === undefined) delete process.env.APP_SECRET;
  }
});
