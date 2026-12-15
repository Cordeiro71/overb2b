'use client';
import { useId, useRef, useState } from 'react';
import { previewSpintax } from '@/lib/preview';
export function MessageEditor({
  subject,
  body,
  change,
  step,
}: {
  subject: string;
  body: string;
  change: (subject: string, body: string) => void;
  step?: number;
}) {
  const [seed, vary] = useState(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const suffix = step ? ' do e-mail ' + step : '';
  const style = 'block mt-1 w-full border border-rule bg-white px-3 py-2 text-sm';
  function insert(token: string) {
    const area = input.current;
    if (!area) return;
    const start = area.selectionStart,
      end = area.selectionEnd;
    change(subject, body.slice(0, start) + token + body.slice(end));
    requestAnimationFrame(() => {
      area.focus();
      area.setSelectionRange(start + token.length, start + token.length);
    });
  }
  return (
    <div className="space-y-3 text-sm min-w-0">
      <label className="block">
        Assunto
        <input
          className={style}
          required
          aria-label={'Assunto' + suffix}
          value={subject}
          onChange={(e) => change(e.target.value, body)}
        />
      </label>
      <div>
        <div className="flex items-center justify-between flex-wrap gap-2">
          <label htmlFor={id}>Mensagem</label>
          <select
            aria-label="Inserir variável"
            className="py-2 text-accent"
            value=""
            onChange={(e) => insert(e.target.value)}
          >
            <option disabled value="">
              Inserir variável
            </option>
            <option value="{{first_name|tudo bem}}">Nome</option>
            <option value="{{company|sua empresa}}">Empresa</option>
            <option value="{{role}}">Cargo</option>
            <option value="{Olá|Oi|Bom dia}">Saudação variável</option>
          </select>
        </div>
        <textarea
          id={id}
          ref={input}
          className={style}
          rows={6}
          aria-label={'Corpo' + suffix}
          required
          value={body}
          onChange={(e) => change(subject, e.target.value)}
        />
      </div>
      <details>
        <summary className="cursor-pointer font-medium">Prévia com dados de exemplo</summary>
        <div className="bg-soft p-3 mt-2 space-y-2 break-words">
          <strong>{previewSpintax(subject, seed)}</strong>
          <p className="whitespace-pre-wrap">{previewSpintax(body, seed)}</p>
          <button type="button" className="text-accent py-2" onClick={() => vary((n) => n + 1)}>
            Variar prévia
          </button>
        </div>
      </details>
    </div>
  );
}
