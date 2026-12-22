import { useState, useEffect } from 'react';

export type City = { nome: string; uf: string; id: string; lat: number; lon: number };
export type Company = {
  cnpj: string;
  nome_exibicao: string;
  razao_social?: string;
  desc_cnae_principal: string;
  cod_cnae_principal?: string;
  porte: string;
  flag_mei_ei: boolean;
  data_inicio_atividade: string;
  bairro: string;
  logradouro: string;
  numero: string;
  cep?: string;
  lat: number;
  lon: number;
  metodo_geo: string;
  erro_estimado_m?: number;
};
export type Group = {
  codigo: string;
  descricao: string;
  total: number;
  abertas_12m: number;
  mei: number;
  nivel: 'secao' | 'divisao' | 'cnae';
};
export type Stats = { total: number; abertas_12m: number; mei: number; grupos: Group[] };
export type Results = { itens: Company[]; total: number; limite: number };
export const number = (n: number) => n.toLocaleString('pt-BR');
export const date = (s: string) => s?.split('-').reverse().join('/') || '—';
export const cnpj = (s: string) => s.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, '$1.$2.$3/$4-$5');
export const api = '/api/companies/';
export async function response(url: string, options?: RequestInit) {
  const r = await fetch(api + url, options);
  if (!r.ok)
    throw new Error(
      (await r.json().catch(() => null))?.error || 'Consulta indisponível. Tente novamente.',
    );
  return r;
}
export function useQuery<T>(url: string, delay = 0) {
  const [result, update] = useState<{ url: string; data?: T; error?: string }>({ url: '' });
  const [attempt, again] = useState(0);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(async () => {
      try {
        const json = await (await response(url, { signal: controller.signal })).json();
        if (!controller.signal.aborted) update({ url, data: json.data ?? json });
      } catch (e) {
        if (controller.signal.aborted) return;
        update({ url, error: (e as Error).message });
        // The service takes a moment to come back after an update. Ask again without a click.
        if (attempt < 5) retry = setTimeout(() => again((n) => n + 1), 5000 * (attempt + 1));
      }
    }, delay);
    return () => {
      clearTimeout(timer);
      clearTimeout(retry);
      controller.abort();
    };
  }, [url, delay, attempt]);
  useEffect(() => again(0), [url]);
  return result.url === url ? result : { url };
}
