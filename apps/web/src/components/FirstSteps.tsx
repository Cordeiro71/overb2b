'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import Link from 'next/link';
import { ChevronDown, ChevronUp, Check, Mail } from 'lucide-react';
import { useClientScope } from './ClientContext';
import { FirstDomain, FirstMailbox } from './FirstMailbox';
import type { FirstSteps as Guide, FirstBox } from '@/lib/first-steps-types';
import type { MailboxPlan } from '@/lib/mailbox-plan';
import { waitingForDns } from '@/lib/domain-status';
import {
  firstPlanNotice,
  matchingTest,
  selectedBox,
  testRequest,
  validateMessage,
} from '@/lib/first-steps-view';
import styles from './FirstSteps.module.css';

const endpoint = '/api/first-steps';
const uncertain = 'Ainda não sabemos se saiu. Confira sua caixa antes de repetir.';
const date = (value: string) =>
  new Date(value).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
type Step = 'intro' | 'connect' | 'existing' | 'edit' | 'preview' | 'result';
type Action = 'reopen' | 'dismiss' | 'save' | 'check' | 'send' | 'confirm';
type Change = { action: Action; clientId: string | null; [name: string]: string | null };
type Assistant = { open(): void; setContext(data: { routeLabel: string }): void };
const assist = () => (window as Window & { OverAssist?: Assistant }).OverAssist;

const tips = {
  client: [
    'Escolha do cliente',
    'Confira o filtro no alto da tela. Se o cliente não estiver na lista, peça à equipe que confira se ele está ativo.',
  ],
  intro: [
    'Primeiros passos',
    'Confira se escolheu a organização certa. Se não encontrar o cliente, abra o filtro no alto da tela e escolha Todos.',
  ],
  connect: [
    'Conexão de e-mail',
    'Confira o endereço e a senha de aplicativo do provedor. Se a leitura falhar, confira se o acesso por IMAP está ativo.',
  ],
  existing: [
    'Caixas existentes',
    'Confira o cliente selecionado. Só aparecem caixas dedicadas a esse cliente. Para trocar a senha, abra Envio e edite a caixa.',
  ],
  edit: [
    'Rascunho',
    'Preencha o assunto e a mensagem. Se o texto não for salvo, confira sua conexão. Evite editar o mesmo rascunho em duas abas.',
  ],
  preview: [
    'Teste de envio',
    'Confira o endereço de destino. Procure por [Teste] no spam e em outras pastas. Se o envio estiver em dúvida, consulte o resultado antes de repetir.',
  ],
  result: ['Campanha salva', 'Confira o cliente no topo. Em Campanhas, procure pelo nome do rascunho.'],
  plan: [
    'Plano de e-mail',
    'Confira se a organização está ligada ao OverRoi ID correto. Se o plano já incluir caixas, confira quantas estão em uso.',
  ],
};

function Help({ step }: { step: keyof typeof tips }) {
  const [present, setPresent] = useState(false);
  const [title, text] = tips[step];
  useEffect(
    () => () => {
      if (present) assist()?.setContext({ routeLabel: 'Hoje' });
    },
    [present, step],
  );
  return (
    <details className={styles.help} onToggle={(e) => setPresent(e.currentTarget.open && !!assist()?.open)}>
      <summary>Não consegui</summary>
      <p>{text}</p>
      {present && (
        <button
          className={styles.link}
          type="button"
          onClick={() => {
            assist()?.setContext({ routeLabel: 'Primeiros passos • ' + title });
            assist()?.open();
          }}
        >
          Abrir OverAssist
        </button>
      )}
    </details>
  );
}

function Example() {
  return (
    <aside className={styles.letter} aria-label="Exemplo de mensagem">
      <p className="eyebrow flex items-center gap-2">
        <Mail size={15} aria-hidden /> Exemplo
      </p>
      <p className="text-sm text-muted">De ana@exemplo.com</p>
      <p className="section-title">Próximos passos da proposta</p>
      <p>Podemos conversar sobre a proposta na quinta?</p>
    </aside>
  );
}

type TextCopy = { subject: string; body: string };
function Editor({
  draft,
  busy,
  disabled,
  member,
  failed,
  save,
  edits,
}: {
  draft: Guide['draft'];
  busy: boolean;
  disabled: boolean;
  member: boolean;
  failed: boolean;
  edits: RefObject<TextCopy | null>;
  save: (subject: string, body: string) => void;
}) {
  const [issue, setIssue] = useState<ReturnType<typeof validateMessage>>();
  const [initial] = useState(() => edits.current ?? draft);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const subject = String(form.get('subject') ?? '');
    const body = String(form.get('body') ?? '');
    const error = validateMessage(subject, body);
    setIssue(error);
    if (error) {
      (e.currentTarget.elements.namedItem(error.field) as HTMLElement)?.focus();
      return;
    }
    save(subject.trim(), body.trim());
  }
  return (
    <form
      method="post"
      className="space-y-4"
      onSubmit={submit}
      noValidate
      data-oa-private
      onChange={(e) => {
        const form = new FormData(e.currentTarget);
        edits.current = { subject: String(form.get('subject')), body: String(form.get('body')) };
        setIssue(undefined);
      }}
    >
      <h3 className={styles.title}>O que você quer perguntar?</h3>
      <label className="block">
        Assunto
        <input
          name="subject"
          className="entry-input"
          required
          maxLength={200}
          readOnly={busy}
          defaultValue={initial?.subject}
          aria-invalid={issue?.field === 'subject'}
          aria-describedby={issue?.field === 'subject' ? 'guide-error' : undefined}
        />
      </label>
      <label className="block">
        Mensagem
        <textarea
          name="body"
          className="entry-input"
          required
          maxLength={10000}
          readOnly={busy}
          rows={6}
          defaultValue={initial?.body}
          aria-invalid={issue?.field === 'body'}
          aria-describedby={issue?.field === 'body' ? 'guide-error' : undefined}
        />
      </label>
      {issue && (
        <p id="guide-error" className="text-danger" role="alert">
          {issue.message}
        </p>
      )}
      <p className="text-muted">Sua campanha fica em rascunho. Nenhum contato será adicionado.</p>
      <button type="submit" className="btn" disabled={disabled}>
        {busy ? 'Salvando…' : failed ? 'Tentar salvar' : member ? 'Salvar rascunho' : 'Salvar e ver prévia'}
      </button>
    </form>
  );
}

function Preview({
  data,
  box,
  busy,
  disabled,
  uncertainSend,
  onChange,
  consult,
  onEdit,
}: {
  data: Guide;
  box: FirstBox;
  busy?: Action;
  disabled: boolean;
  uncertainSend: boolean;
  onChange: (change: Change) => void;
  consult: () => void;
  onEdit: () => void;
}) {
  const { draft, email, retryAt, clientId } = data;
  const test = matchingTest(data, box);
  const [missing, setMissing] = useState(false);
  const [now, setTime] = useState(Date.now);
  useEffect(() => {
    setTime(Date.now());
    const ms = retryAt ? Date.parse(retryAt) - Date.now() : 0;
    if (ms > 0) {
      const timer = setTimeout(() => setTime(Date.now()), ms + 100);
      return () => clearTimeout(timer);
    }
  }, [retryAt]);
  if (!draft) return null;
  const sent = test?.state === 'accepted';
  const waiting = data.test?.state === 'sending' || busy === 'send';
  const unknown = uncertainSend || test?.state === 'unknown';
  const limited = retryAt && Date.parse(retryAt) > now;
  const confirmed = test?.state === 'confirmed';
  return (
    <div className="space-y-4">
      <h3 className={styles.title} aria-live="polite">
        {confirmed
          ? 'Seu primeiro e-mail chegou'
          : sent
            ? 'Teste enviado. Chegou aí?'
            : 'Enviar um teste para você?'}
      </h3>
      <div className={styles.letter} data-oa-private>
        <div className="space-y-1 text-sm">
          <p>
            De <strong>{box.email}</strong>
          </p>
          <p>
            Para <strong>{email ?? 'Endereço ainda não verificado'}</strong>
          </p>
        </div>
        <p className="section-title">[Teste] {draft.subject}</p>
        <p className="whitespace-pre-wrap">{draft.body}</p>
      </div>
      <p>
        {sent || confirmed ? 'Nenhum cliente recebeu o teste.' : 'Só você vai receber.'} A campanha continua
        parada.
      </p>
      {!email && <p role="alert">Confirme o e-mail da sua conta antes de enviar o teste.</p>}
      {waiting && <p role="status">Pedimos o envio. Estamos conferindo a resposta do servidor.</p>}
      {!waiting && unknown && <p role="status">{uncertain}</p>}
      {!waiting && !unknown && test?.state === 'failed' && (
        <p role="alert">O envio falhou. Confira o acesso da caixa em Envio antes de tentar de novo.</p>
      )}
      {sent && (
        <div className={styles.actions}>
          <button
            className="btn"
            disabled={disabled}
            onClick={() => onChange({ action: 'confirm', clientId, attempt: test.attempt })}
          >
            {busy === 'confirm' ? 'Confirmando…' : 'Chegou'}
          </button>
          <button type="button" className={styles.link} onClick={() => setMissing(true)}>
            Não encontrei
          </button>
        </div>
      )}
      {missing && sent && <p role="status">Confira o spam e procure por [Teste].</p>}
      {limited && (
        <p>
          Você pode fazer outro teste em <time dateTime={retryAt}>{date(retryAt)}</time>.
        </p>
      )}
      <div className={styles.actions}>
        {(waiting || unknown) && (
          <button className="btn secondary" disabled={disabled} onClick={consult}>
            Consultar envio
          </button>
        )}
        {!waiting && !limited && email && !confirmed && (!sent || missing) && (
          <button
            className="btn"
            disabled={disabled}
            onClick={() => {
              const change = testRequest(data, box, crypto.randomUUID(), Date.now());
              if (change) onChange(change);
            }}
          >
            {test || unknown ? 'Enviar outro teste para mim' : 'Enviar teste para mim'}
          </button>
        )}
        {!waiting && (
          <button className={styles.link} disabled={!!busy} onClick={onEdit}>
            Editar rascunho
          </button>
        )}
      </div>
    </div>
  );
}

export function FirstSteps() {
  const { clients, selectedClientId, setSelectedClientId, refreshClients } = useClientScope();
  const [data, setData] = useState<Guide>();
  const [plan, setPlan] = useState<MailboxPlan | null>();
  const [checkingPlan, setCheckingPlan] = useState(false);
  const [planVersion, bumpPlan] = useState(0);
  const [step, setStep] = useState<Step>();
  const [selected, select] = useState('');
  const [clientChoice, choose] = useState('');
  const [busy, setBusy] = useState<Action>();
  const [connecting, setConnecting] = useState(false);
  const [collapsed, collapse] = useState(false);
  const [offline, setOffline] = useState(false);
  const [error, fail] = useState('');
  const [unsure, setUnsure] = useState(false);
  const [requested, setRequested] = useState(false);
  const [accessLost, setAccessLost] = useState(false);
  const [savedCopy, setSavedCopy] = useState<Guide['draft']>();
  const [connectedId, setConnectedId] = useState('');
  const edits = useRef<TextCopy | null>(null);
  const [focus, focusNext] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const request = useRef<AbortController | null>(null);
  const posting = useRef(false);
  const currentClient = useRef(selectedClientId);
  const active = clients.filter((c) => c.status === 'active');
  const clientId = data?.clientId || selectedClientId || null;
  const client = active.find((c) => c.id === clientId);
  const box = data && selectedBox(data, selected);
  const done = step === 'result' && data?.completed;
  const show = !!(data?.available && (data.visible || done));
  const needPlan = show && !data?.member && !done;
  const locked = !!busy || connecting;
  const disabled = locked || offline;
  const defaultStep = data?.member
    ? 'intro'
    : box?.verified && data?.draft?.mailboxId === box.id
      ? 'preview'
      : 'intro';
  const desired = step ?? defaultStep;
  const view =
    !data?.member &&
    (desired === 'preview' || desired === 'edit') &&
    (!box?.verified || (desired === 'preview' && data?.draft?.mailboxId !== box.id))
      ? 'existing'
      : desired;
  const notice = needPlan && firstPlanNotice(plan ?? null, view !== 'connect' && !!data?.boxes.length);
  const waitingForPlan = needPlan && plan === undefined;
  const blocked = waitingForPlan || !!notice;
  const retryPlan = () => bumpPlan((n) => n + 1);
  const move = (to: Step) => {
    fail('');
    collapse(false);
    setStep(to);
    focusNext((n) => n + 1);
  };

  // Abort obsolete reads on a mutation or a scope change. Reads never interrupt a write.
  const load = useCallback(
    async (change?: Change, forceEditor = false, silent = false): Promise<void> => {
      if (posting.current || (silent && request.current)) return;
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      const action = change?.action;
      if (action) {
        posting.current = true;
        setBusy(action);
      }
      if (!silent) fail('');
      if (action === 'reopen') setRequested(true);
      const scoped = currentClient.current ? '?clientId=' + encodeURIComponent(currentClient.current) : '';
      let refresh = false;
      try {
        const response = await fetch(endpoint + (change ? '' : scoped), {
          cache: 'no-store',
          signal: controller.signal,
          ...(change && {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(change),
          }),
        });
        if (controller.signal.aborted) return;
        if ([401, 403, 404].includes(response.status)) {
          currentClient.current = selectedClientId;
          setAccessLost(true);
          edits.current = null;
          setConnectedId('');
          setData(undefined);
          setSavedCopy(undefined);
          setStep(undefined);
          select('');
          fail('O acesso mudou. Escolha novamente o cliente ou confira a conta com sua equipe.');
          void refreshClients();
          return;
        }
        if (!response.ok) {
          const reason = await response.json().catch(() => null);
          if (controller.signal.aborted) return;
          if ([402, 503].includes(response.status)) retryPlan();
          if (action === 'save')
            fail('Não conseguimos salvar. Seu texto continua aqui. ' + (reason?.error ?? ''));
          else if (action !== 'send' && !silent)
            fail(reason?.error || 'Não conseguimos atualizar os primeiros passos agora.');
          if (action === 'check' && response.status === 422) {
            setData(
              (previous) =>
                previous && {
                  ...previous,
                  boxes: previous.boxes.map((b) =>
                    b.id === change?.mailboxId ? { ...b, verified: false } : b,
                  ),
                },
            );
          }
          if (action === 'send') {
            refresh = true;
            setUnsure(response.status >= 500 || response.status === 409);
            fail(reason?.error || '');
          }
          return;
        }
        const result: Guide = await response.json();
        if (controller.signal.aborted) return;
        const target = change?.clientId || currentClient.current;
        if (result.available && target && result.clientId !== target) {
          currentClient.current = selectedClientId;
          setAccessLost(true);
          edits.current = null;
          setConnectedId('');
          setData(undefined);
          setSavedCopy(undefined);
          select('');
          fail('Este cliente não está mais disponível. Escolha outro cliente.');
          void refreshClients();
          return;
        }
        if (
          action === 'reopen' &&
          change?.clientId &&
          change.clientId !== currentClient.current &&
          result.available
        ) {
          if (forceEditor) history.replaceState(history.state, '', '/dashboard?primeiros=rascunho');
          setSelectedClientId(change.clientId);
          return;
        }
        setAccessLost(false);
        if (!result.visible || action === 'save' || action === 'reopen') edits.current = null;
        currentClient.current = result.clientId || selectedClientId;
        setConnectedId('');
        setData(result);
        if (result.test || action === 'send') setUnsure(false);
        if (action === 'dismiss') {
          setRequested(false);
          setStep(undefined);
          setSavedCopy(undefined);
          select('');
        } else if (action === 'reopen') {
          collapse(false);
          if (forceEditor && result.member) {
            setSavedCopy(result.draft);
            setStep('edit');
          } else setStep(undefined);
        } else if (action === 'save' || action === 'confirm') {
          setSavedCopy(undefined);
          setStep(result.completed && (action === 'confirm' || result.member) ? 'result' : 'preview');
        } else if (action === 'check' && result.boxes.some((b) => b.id === change?.mailboxId && b.verified)) {
          if (!edits.current) setSavedCopy(result.draft);
          setStep('edit');
        }
        if (action) focusNext((n) => n + 1);
      } catch {
        if (controller.signal.aborted || silent) return;
        if (action === 'send') {
          refresh = true;
          setUnsure(true);
        } else
          fail(
            action === 'save'
              ? 'Não conseguimos salvar. Seu texto continua aqui.'
              : 'Sem resposta do servidor. Confira sua conexão e tente novamente.',
          );
      } finally {
        if (!controller.signal.aborted) {
          request.current = null;
          posting.current = false;
          setBusy(undefined);
          if (refresh)
            queueMicrotask(() => {
              if (!controller.signal.aborted) void load(undefined, false, true);
            });
        }
      }
    },
    [refreshClients, selectedClientId, setSelectedClientId],
  );

  useEffect(() => {
    const start = setTimeout(() => {
      const url = new URL(window.location.href);
      const entry = url.searchParams.get('primeiros');
      setOffline(!navigator.onLine);
      if (entry) {
        url.searchParams.delete('primeiros');
        history.replaceState(history.state, '', url);
        void load({ action: 'reopen', clientId: selectedClientId || null }, entry === 'rascunho');
      } else void load();
    }, 0);
    return () => {
      clearTimeout(start);
      request.current?.abort();
      posting.current = false;
    };
  }, [load, selectedClientId]);

  useEffect(() => {
    function reopen() {
      if (show && !done) {
        collapse(false);
        focusNext((n) => n + 1);
      } else void load({ action: 'reopen', clientId });
    }
    function online() {
      setOffline(false);
      if (document.hidden) return;
      if ((show && !done) || !data) void load(undefined, false, true);
      if (needPlan) retryPlan();
    }
    const offlineNow = () => setOffline(true);
    function visibility() {
      if (!document.hidden && navigator.onLine) online();
    }
    window.addEventListener('first-steps:open', reopen);
    window.addEventListener('online', online);
    window.addEventListener('offline', offlineNow);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('first-steps:open', reopen);
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offlineNow);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [load, clientId, needPlan, show, done, data]);

  useEffect(() => {
    if (!needPlan) {
      setPlan(undefined);
      return;
    }
    const controller = new AbortController();
    setCheckingPlan(true);
    fetch('/api/plan?fresh=1', { cache: 'no-store', signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((value) => {
        if (!controller.signal.aborted) setPlan(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) setPlan(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) setCheckingPlan(false);
      });
    return () => controller.abort();
  }, [needPlan, planVersion]);

  const pollDns =
    box &&
    waitingForDns({
      dns_score: box.dnsScore,
      dns_checked_at: box.dnsCheckedAt,
      dns_health: box.dnsHealth,
    });
  const polling = data?.test?.state === 'sending';
  useEffect(() => {
    if (!show || done || offline || collapsed || (!polling && !pollDns)) return;
    let count = 0;
    const timer = setInterval(
      () => {
        if (document.hidden || !navigator.onLine || request.current) return;
        void load(undefined, false, true);
        if (polling && ++count === 46) clearInterval(timer);
      },
      polling ? 4000 : 30000,
    );
    return () => clearInterval(timer);
  }, [show, done, offline, collapsed, polling, pollDns, load]);

  useEffect(() => {
    if (focus) heading.current?.focus();
  }, [focus]);

  if (!data || !show) {
    if (!error && (!requested || busy || data?.available)) return null;
    return (
      <div className="mb-6 flex flex-wrap items-center gap-3 text-sm">
        <span role="status">{error || 'Primeiros passos indisponíveis. Você pode continuar em Hoje.'}</span>
        {error && (
          <button
            className="btn secondary"
            onClick={() => {
              if (selectedClientId && accessLost) setSelectedClientId('');
              else void load(requested ? { action: 'reopen', clientId } : undefined);
            }}
          >
            {selectedClientId && accessLost ? 'Escolher cliente' : 'Tentar de novo'}
          </button>
        )}
      </div>
    );
  }

  const member = data.member;
  const draft = data.draft;
  const name = client?.name ?? '';
  const showClient = !client && (!member || view !== 'intro');
  const showDomain = !member && box?.verified && (view === 'edit' || view === 'preview');
  const title = done
    ? 'Concluído'
    : showClient
      ? 'Cliente'
      : member
        ? 'Equipe'
        : connectedId
          ? '2 de 3 · Mensagem'
          : view === 'preview'
            ? '3 de 3 · Teste'
            : view === 'edit'
              ? '2 de 3 · Mensagem'
              : '1 de 3 · Caixa';
  function edit() {
    if (!edits.current) setSavedCopy(draft);
    move('edit');
  }
  const pickClient = (
    <div className="space-y-3">
      <h3 className="section-title">
        {member ? 'Para qual cliente é a mensagem?' : 'Qual cliente vai usar esta caixa?'}
      </h3>
      {active.length ? (
        <>
          <label className="block">
            Cliente
            <select className="entry-input" value={clientChoice} onChange={(e) => choose(e.target.value)}>
              <option value="">Escolha um cliente</option>
              {active.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <button
            className="btn"
            disabled={disabled || !clientChoice}
            onClick={() => void load({ action: 'reopen', clientId: clientChoice }, member)}
          >
            Usar {active.find((c) => c.id === clientChoice)?.name || 'cliente'}
          </button>
        </>
      ) : member ? (
        <p>Peça à sua equipe que ative um cliente para preparar a mensagem.</p>
      ) : (
        <Link className="btn" href="/clients">
          Cadastrar cliente
        </Link>
      )}
    </div>
  );
  const planWarning = blocked && (
    <div className="space-y-3 border-l-2 border-rule pl-4">
      <p role="status">{waitingForPlan ? 'Conferindo o plano…' : notice}</p>
      {!waitingForPlan && (
        <div className={styles.actions}>
          {plan?.state === 'unlinked' ? (
            <Link href="/settings#plano" className="btn">
              Vincular conta
            </Link>
          ) : (
            plan?.url && (
              <a href={plan.url} target="_blank" rel="noreferrer" className="btn">
                Ver planos
              </a>
            )
          )}
          <button className="btn secondary" disabled={disabled || checkingPlan} onClick={retryPlan}>
            {checkingPlan ? 'Conferindo…' : 'Conferir novamente'}
          </button>
          {view === 'connect' && data.boxes.length > 0 && (
            <button className={styles.link} disabled={locked} onClick={() => move('existing')}>
              Já uso uma caixa
            </button>
          )}
        </div>
      )}
    </div>
  );
  const introduction = !member && view === 'intro' && (
    <>
      <h3 className={styles.title}>Veja como seu e-mail chega</h3>
      <p>
        Você vai enviar um teste só para você e guardar a campanha. Caixas novas precisam de{' '}
        <strong>14 dias de preparo</strong> antes de enviar para clientes.
      </p>
    </>
  );
  const intro = member ? (
    <>
      <h3 className={styles.title}>Você está na equipe de {data.organization}.</h3>
      <p>Aqui você pode responder conversas e preparar mensagens.</p>
      <div className={styles.actions}>
        <Link href="/unibox" className="btn">
          Ver conversas
        </Link>
        <button className={styles.link} onClick={edit}>
          {draft ? 'Editar rascunho' : 'Preparar rascunho'}
        </button>
      </div>
    </>
  ) : (
    <>
      {box?.verified && (
        <p>
          Envio e leitura das respostas verificados para <strong>{box.email}</strong>.
        </p>
      )}
      <div className={styles.actions}>
        {box?.verified ? (
          <button className="btn" onClick={edit}>
            Preparar a mensagem
          </button>
        ) : (
          <button className="btn" disabled={disabled || checkingPlan} onClick={() => move('connect')}>
            Conectar minha caixa
          </button>
        )}
        <button className={styles.link} onClick={() => move('existing')}>
          {box?.verified ? 'Usar outra caixa' : 'Já uso uma caixa'}
        </button>
      </div>
    </>
  );

  const existing = (
    <div className="space-y-4">
      <h3 className={styles.title}>Caixas de {name}</h3>
      {data.boxes.length ? (
        <>
          <label className="block">
            Caixa de envio
            <select
              className="entry-input"
              disabled={locked}
              value={box?.id || ''}
              onChange={(e) => {
                select(e.target.value);
                fail('');
              }}
            >
              {!box && <option value="">Escolha uma caixa</option>}
              {data.boxes.map((b) => (
                <option value={b.id} key={b.id}>
                  {b.email}
                </option>
              ))}
            </select>
          </label>
          {box && (
            <>
              <p role="status">
                {busy === 'check'
                  ? 'Conferindo envio e leitura das respostas…'
                  : box.verified
                    ? 'Envio e leitura das respostas verificados.'
                    : 'Confira o envio e a leitura das respostas antes de continuar.'}
              </p>
              <div className={styles.actions}>
                {box.verified && (
                  <button className="btn" disabled={disabled} onClick={edit}>
                    Preparar a mensagem
                  </button>
                )}
                <button
                  className={box.verified ? 'btn secondary' : 'btn'}
                  disabled={disabled || checkingPlan}
                  onClick={() => void load({ action: 'check', clientId, mailboxId: box.id })}
                >
                  {box.verified ? 'Conferir novamente' : 'Verificar acesso'}
                </button>
                {error && (
                  <Link className={styles.link} href="/mailboxes">
                    Corrigir acesso
                  </Link>
                )}
              </div>
            </>
          )}
        </>
      ) : (
        <p>
          Nenhuma caixa dedicada a {name} foi encontrada. Confira o cliente no topo da tela ou conecte uma
          nova caixa.
        </p>
      )}
      <button className={styles.link} disabled={locked} onClick={() => move('connect')}>
        Conectar outra caixa
      </button>
    </div>
  );

  const result = member ? (
    <>
      <h3 className={styles.title}>Sua mensagem ficou salva para a equipe revisar.</h3>
      <p>{draft?.subject}</p>
      <Link href="/unibox" className="btn">
        Ver conversas
      </Link>
    </>
  ) : (
    <>
      <h3 className={styles.title}>Seu primeiro e-mail chegou</h3>
      {draft && (
        <>
          <p>
            A campanha <strong>{draft.name}</strong> está salva em {name}. Nenhum cliente recebeu o teste.
          </p>
          {box?.status === 'warming' && box.readyAt && (
            <p>
              Previsão para concluir o preparo em{' '}
              <time dateTime={box.readyAt}>{new Date(box.readyAt).toLocaleDateString('pt-BR')}</time>.
            </p>
          )}
          <Link className="btn" href={'/campaigns/' + encodeURIComponent(draft.campaignId)}>
            {box?.status === 'ready' ? 'Revisar campanha' : 'Ver minha campanha'}
          </Link>
          <details className={styles.help}>
            <summary>
              {box?.hasContacts
                ? 'Quer ver as conversas dos últimos 90 dias?'
                : 'Quer trazer seus primeiros contatos?'}
            </summary>
            <p>
              {box?.hasContacts
                ? 'Em Importações, escolha Histórico de 90 dias para conferir as conversas desta caixa.'
                : 'Confira a planilha antes de confirmar. Cada endereço que você validar usa uma validação do plano.'}
            </p>
            <Link
              className={styles.link}
              href="/imports"
              onClick={() => clientId && setSelectedClientId(clientId)}
            >
              {box?.hasContacts ? 'Abrir importações' : 'Conferir planilha'}
            </Link>
          </details>
        </>
      )}
    </>
  );

  return (
    <section className={styles.guide} aria-labelledby="guide-heading" data-first-steps>
      <div className={styles.header}>
        <h2
          ref={heading}
          tabIndex={-1}
          id="guide-heading"
          className="flex flex-wrap items-center gap-x-3 gap-y-1"
        >
          <span className="eyebrow">Primeiros passos</span>
          <span className="font-semibold">{title}</span>
          {name && <span className="text-muted">{name}</span>}
        </h2>
        <div className={styles.actions}>
          {!done && (
            <button
              className={styles.link}
              aria-controls="guide-content"
              aria-expanded={!collapsed}
              onClick={() => collapse(!collapsed)}
            >
              {collapsed ? (
                <>
                  Retomar <ChevronDown size={15} />
                </>
              ) : (
                <>
                  Recolher <ChevronUp size={15} />
                </>
              )}
            </button>
          )}
          <button
            className={styles.link}
            disabled={disabled}
            onClick={() => void load({ action: 'dismiss', clientId })}
          >
            {done ? 'Voltar para Hoje' : 'Agora não'}
          </button>
        </div>
      </div>
      {offline && (
        <p role="alert" className="text-warning">
          Sem conexão. Você pode escrever. Para salvar ou enviar, conecte-se novamente.
        </p>
      )}
      {error && (
        <p role="alert" className="text-danger pb-2">
          {error}
        </p>
      )}
      <div id="guide-content" hidden={collapsed}>
        <div className={styles.layout}>
          <div className="min-w-0 space-y-4">
            {introduction}
            {planWarning}
            {(!blocked || view === 'edit' || connectedId) &&
              (done ? (
                result
              ) : showClient ? (
                pickClient
              ) : connectedId ? (
                <>
                  <p role="status">
                    Envio e leitura das respostas verificados. {error ? '' : 'Atualizando a caixa…'}
                  </p>
                  {error && (
                    <button className="btn secondary" disabled={disabled} onClick={() => void load()}>
                      Conferir caixa
                    </button>
                  )}
                </>
              ) : view === 'intro' ? (
                intro
              ) : view === 'existing' ? (
                existing
              ) : view === 'connect' && client ? (
                <>
                  <FirstMailbox
                    key={client.id}
                    clientId={client.id}
                    clientName={name}
                    disabled={disabled || checkingPlan}
                    onBusyChange={setConnecting}
                    onConnected={(id) => {
                      select(id);
                      setConnectedId(id);
                      if (!edits.current) setSavedCopy(draft);
                      move('edit');
                      void load();
                      retryPlan();
                    }}
                  />
                  <button className={styles.link} disabled={locked} onClick={() => move('existing')}>
                    Já uso uma caixa
                  </button>
                </>
              ) : view === 'edit' ? (
                <>
                  {box && (
                    <p role="status">
                      <Check className="inline-block mr-2 text-accent" size={17} />
                      Envio e leitura das respostas verificados. De <strong>{box.email}</strong>
                    </p>
                  )}
                  <Editor
                    draft={savedCopy ?? null}
                    edits={edits}
                    busy={busy === 'save'}
                    disabled={disabled || blocked || (needPlan && checkingPlan)}
                    failed={!!error}
                    member={member}
                    save={(subject, body) =>
                      void load({
                        action: 'save',
                        subject,
                        body,
                        clientId,
                        campaignId: savedCopy?.campaignId ?? null,
                        revision: savedCopy?.revision ?? null,
                        ...(!member && box ? { mailboxId: box.id } : {}),
                      })
                    }
                  />
                </>
              ) : (
                view === 'preview' &&
                box && (
                  <Preview
                    data={data}
                    box={box}
                    busy={busy}
                    disabled={disabled || checkingPlan}
                    uncertainSend={unsure}
                    onChange={(change) => void load(change)}
                    consult={() => void load()}
                    onEdit={edit}
                  />
                )
              ))}
            {!member && showDomain && (
              <button className={styles.link} disabled={locked} onClick={() => move('existing')}>
                Trocar caixa
              </button>
            )}
            {!done && <Help key={view} step={blocked ? 'plan' : showClient ? 'client' : view} />}
          </div>
          {showDomain ? (
            <FirstDomain
              key={box.id}
              box={box}
              clientName={name}
              disabled={disabled}
              onChecked={() => void load()}
            />
          ) : (
            !done && (!member || view === 'edit') && <Example />
          )}
        </div>
      </div>
    </section>
  );
}
