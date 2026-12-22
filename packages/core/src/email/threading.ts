import { randomUUID } from 'node:crypto';
import { extractDomainFromEmail } from './dns.js';

/**
 * RFC 5322 Email Threading Helpers
 * Preserves exact Message-ID, In-Reply-To, and References headers so Gmail and Outlook
 * keep follow-ups and Unibox replies seamlessly inside the same thread.
 */

export function generateMessageId(fromEmail: string): string {
  const domain = extractDomainFromEmail(fromEmail) || 'overb2b.local';
  const id = randomUUID().replace(/-/g, '');
  return `<${id}.${Date.now()}@${domain}>`;
}

export function normalizeMessageId(id: string | null | undefined): string | null {
  if (!id) return null;
  const trimmed = id.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('<') && trimmed.endsWith('>')) return trimmed;
  return `<${trimmed.replace(/^<|>$/g, '')}>`;
}

export function buildReplySubject(originalSubject: string): string {
  const clean = originalSubject.trim();
  if (/^re:/i.test(clean)) return clean;
  return `Re: ${clean}`;
}

export function buildReplyHeaders(thread: {
  lastMessageId: string | null;
  rootMessageId: string | null;
  referencesChain: string[];
}): { inReplyTo?: string; references?: string[] } {
  const chain: string[] = [];
  const pushUnique = (id: string | null | undefined) => {
    const norm = normalizeMessageId(id);
    if (norm && !chain.includes(norm)) chain.push(norm);
  };

  pushUnique(thread.rootMessageId);
  for (const ref of thread.referencesChain || []) {
    pushUnique(ref);
  }
  pushUnique(thread.lastMessageId);

  const inReplyTo = normalizeMessageId(thread.lastMessageId) ?? chain[chain.length - 1];
  if (!inReplyTo) return {};

  return {
    inReplyTo,
    references: chain,
  };
}

/** Postgres refuses the NUL character and half of an emoji cut in the middle. */
export function storableText(text: string): string {
  return text.replaceAll('\0', '').replace(/[\uD800-\uDFFF]/gu, '');
}
