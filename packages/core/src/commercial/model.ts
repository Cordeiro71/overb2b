import { createHash } from 'node:crypto';
export type Assumptions = {
  target: number;
  qualified: number;
  booking: number;
  positive: number;
  messages: number;
  days: number;
  daily: number;
  slots: number;
  maxAcquisition: number;
  close: number;
  effort: number;
};
export function plan(a: Assumptions) {
  const bookings = Math.ceil((a.target * 100) / a.qualified);
  const positive = Math.ceil((bookings * 100) / a.booking);
  const companies = Math.ceil((positive * 100) / a.positive);
  const messages = Math.ceil(companies * a.messages);
  return {
    bookings,
    positive,
    companies,
    messages,
    boxes: Math.ceil(messages / (a.days * a.daily)),
    slotGap: Math.max(0, bookings - a.slots),
    ceiling: a.close ? Math.max(0, Math.round((a.maxAcquisition * a.close) / 100 - a.effort)) : null,
  };
}
export function arm(campaign: string, company: string) {
  return createHash('sha256')
    .update(campaign + ':' + company)
    .digest()[0] < 128
    ? 'A'
    : 'B';
}
export type Signal = {
  kind: string;
  occurred_at: Date;
  decision: string;
  evidence: string;
  source: string;
};
export function intent(events: Signal[], now = Date.now()) {
  const weights: Record<string, number> = {
    proposal_request: 55,
    callback: 45,
    interest: 35,
    expansion: 20,
    hiring: 10,
    change: 10,
  };
  const points = new Map<string, number>();
  for (const e of events) {
    const age = (now - e.occurred_at.getTime()) / 86400000;
    if (age < 0 || age > 90 || e.decision !== 'confirmed' || !Object.hasOwn(weights, e.kind)) continue;
    const n = Math.round(weights[e.kind] * (age <= 14 ? 1 : age <= 30 ? 0.6 : 0.25));
    points.set(e.kind, Math.max(n, points.get(e.kind) || 0));
  }
  const direct = ['proposal_request', 'callback', 'interest'].some((k) => points.has(k));
  return {
    score: Math.min(
      direct ? 100 : 30,
      [...points.values()].reduce((a, b) => a + b, 0),
    ),
    direct,
    points: Object.fromEntries(points),
  };
}
export type Sample = {
  company_id: string;
  segment: string;
  region: string;
  size_band: string;
  outcome: string | null;
};
const keys = ['segment', 'region', 'size_band'] as const;
export function comparison(samples: Sample[]) {
  const training = new Map(
    samples
      .filter((s) => s.outcome === 'qualified' || s.outcome === 'lost')
      .map((s) => [s.company_id, s]),
  );
  const counts = new Map<string, number>();
  const token = (s: Sample, k: (typeof keys)[number], outcome: string) =>
    JSON.stringify([k, s[k]?.toLowerCase(), outcome]);
  let totalWins = 0;
  for (const s of training.values()) {
    if (s.outcome === 'qualified') totalWins++;
    for (const k of keys) {
      const t = token(s, k, s.outcome!);
      counts.set(t, (counts.get(t) || 0) + 1);
    }
  }
  return (target: Sample) => {
    const exclude = training.get(target.company_id);
    const wins = totalWins - Number(exclude?.outcome === 'qualified');
    const losses = training.size - totalWins - Number(exclude?.outcome === 'lost');
    if (!wins || !losses) return null;
    const details = keys.flatMap((key) => {
      if (!target[key]) return [];
      const count = (outcome: string) => {
        const t = token(target, key, outcome);
        return (
          (counts.get(t) || 0) -
          Number(!!exclude && exclude.outcome === outcome && token(exclude, key, outcome) === t)
        );
      };
      const w = count('qualified'),
        l = count('lost');
      if (!w && !l) return [];
      return [{ key, w, l, diff: (w + 1) / (wins + 2) - (l + 1) / (losses + 2) }];
    });
    if (!details.length) return null;
    return {
      index: Math.round((100 * details.reduce((a, b) => a + b.diff, 0)) / details.length),
      wins,
      losses,
      details,
    };
  };
}
export function similar(target: Sample, samples: Sample[]) {
  return comparison(samples)(target);
}
export function simulate(text: string) {
  const flags: string[] = [];
  if (/garant|com certeza|100%|sem risco|prometo/i.test(text))
    flags.push('Troque a promessa por uma evidência verificável.');
  if (text.length > 600) flags.push('Reduza o texto para facilitar a leitura.');
  if ((text.match(/\?/g) || []).length !== 1)
    flags.push('Faça uma pergunta clara, com um único próximo passo.');
  if (/urgente|última chance|só hoje/i.test(text)) flags.push('Retire a pressão de prazo.');
  return flags;
}
