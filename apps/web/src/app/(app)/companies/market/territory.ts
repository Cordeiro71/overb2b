export type Nivel = 'municipio' | 'uf';

export interface Campo {
  indicador: string;
  rotulo: string;
  rotulo_curto: string;
  descricao: string | null;
  periodo: string | null;
  valor: number | string | boolean | null;
  unidade: string | null;
  fonte: string | null;
  url: string | null;
  selo: string | null;
  selo_texto: string | null;
  percentil_br: number | null;
  percentil_uf: number | null;
  posicao_br: number | null;
  posicao_uf: number | null;
  n_br: number | null;
  n_uf: number | null;
  mediana_br: number | null;
  mediana_uf: number | null;
}

export interface Lugar {
  nivel: Nivel;
  id: string;
  nome: string;
  sigla_uf: string | null;
  nome_uf?: string | null;
  regiao: string | null;
  resumo: Campo[];
  temas: { tema: string; principais?: string[]; indicadores: Campo[] }[];
  insights: { texto: string; fonte: string | null }[];
  parecidos?: { id: string; nome: string; sigla_uf: string; mesma_uf: boolean }[];
  avisos: string[];
}

export interface Achado {
  nivel: Nivel;
  id: string;
  nome: string;
  sigla_uf: string;
}

export interface IndicadorMeta {
  indicador: string;
  rotulo: string;
  rotulo_curto: string;
  descricao: string | null;
  periodo: string | null;
  tema: string;
  fonte: string | null;
  unidade: string | null;
  selo: string | null;
  numerico: boolean;
  normalizacoes: string[];
}

export interface LinhaRanking {
  posicao: number;
  id: string;
  nome: string;
  sigla_uf: string | null;
  valor: number | null;
  pop: number | null;
}

const nf = (max: number) => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: max });

/** 1.187.974 vira "1,19 mi"; 80.646.591.220 vira "80,6 bi". Abaixo de um milhão o número sai inteiro. */
export function compacto(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e12) return `${nf(2).format(n / 1e12)} tri`;
  if (a >= 1e9) return `${nf(1).format(n / 1e9)} bi`;
  if (a >= 1e6) return `${nf(2).format(n / 1e6)} mi`;
  if (a >= 100) return nf(0).format(n);
  if (a >= 10) return nf(1).format(n);
  return nf(2).format(n);
}

/** O número pronto para a tela e o que vem depois dele em letra pequena ("habitantes", "por mês"). */
export function valorTexto(
  valor: Campo['valor'],
  unidade: string | null,
  exato = false,
): { num: string; sufixo: string } {
  if (valor === null || valor === undefined || valor === '') return { num: '—', sufixo: '' };
  if (typeof valor === 'boolean') return { num: valor ? 'Sim' : 'Não', sufixo: '' };
  if (typeof valor === 'string') return { num: valor, sufixo: '' };
  const u = (unidade ?? '').trim();
  const n = (x: number) => (exato ? nf(2).format(x) : compacto(x));
  if (u === '%') return { num: `${nf(1).format(valor)}%`, sufixo: '' };
  if (u === 'R$ mil') return { num: `R$ ${n(valor * 1000)}`, sufixo: '' };
  if (u.startsWith('R$')) return { num: `R$ ${n(valor)}`, sufixo: u.slice(2).trim() };
  if (u.startsWith('US$')) return { num: `US$ ${n(valor)}`, sufixo: u.slice(3).trim() };
  if (u === 'texto' || u === 'sim/não') return { num: String(valor), sufixo: '' };
  return { num: n(valor), sufixo: u };
}

export type Normalizar = 'total' | 'per_capita' | 'por_km2';

/** O valor de um ranking dividido pela população ou pela área. Contagem por habitante sai por mil, que é legível. */
export function valorNormalizado(
  valor: number | null,
  unidade: string | null,
  normalizar: Normalizar,
): { num: string; sufixo: string } {
  if (valor === null || normalizar === 'total') return valorTexto(valor, unidade);
  const u = (unidade ?? '').trim();
  const moeda = u.startsWith('R$') ? 'R$' : u.startsWith('US$') ? 'US$' : null;
  const por = normalizar === 'per_capita' ? 'por habitante' : 'por km²';
  if (moeda) return { num: `${moeda} ${compacto(u === 'R$ mil' ? valor * 1000 : valor)}`, sufixo: por };
  if (normalizar === 'per_capita')
    return { num: compacto(valor * 1000), sufixo: `${u} por mil habitantes`.trim() };
  return { num: compacto(valor), sufixo: `${u} ${por}`.trim() };
}

export const valorLinha = (valor: Campo['valor'], unidade: string | null, exato = false) => {
  const v = valorTexto(valor, unidade, exato);
  return v.sufixo ? `${v.num} ${v.sufixo}` : v.num;
};

/** "14º entre 5.570 municípios": a posição conta do maior para o menor valor, sem juízo de bom ou ruim. */
export function posicaoTexto(c: Pick<Campo, 'posicao_br' | 'n_br'>, nivel: Nivel): string | null {
  if (!c.posicao_br || !c.n_br) return null;
  return `${nf(0).format(c.posicao_br)}º maior entre ${nf(0).format(c.n_br)} ${nivel === 'uf' ? 'estados' : 'municípios'}`;
}

export const temValor = (c: Campo) => c.valor !== null && c.valor !== undefined && c.valor !== '';

/** Ordem de leitura de quem estuda um mercado: gente, dinheiro, empresas, trabalho; o resto depois. */
export const ORDEM_TEMAS = [
  'População e domicílios',
  'Renda e consumo',
  'Empresas',
  'Trabalho e emprego',
  'Economia e setor público',
  'Finanças e crédito',
  'Educação',
  'Saúde',
  'Mobilidade e transporte',
  'Energia, telecom e saneamento',
  'Segurança',
  'Agro e meio ambiente',
  'Território e localização',
  'Indicadores sintéticos',
];

export const ordenarTemas = <T extends { tema: string }>(temas: T[]): T[] =>
  [...temas].sort((a, b) => {
    const ia = ORDEM_TEMAS.indexOf(a.tema);
    const ib = ORDEM_TEMAS.indexOf(b.tema);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.tema.localeCompare(b.tema, 'pt-BR');
  });

/**
 * Os indicadores que abrem um tema. Quem escolhe é o motor (`principais`, uma lista só para a tela e para as IAs);
 * sem essa lista, valem os primeiros com valor.
 */
export function essenciais(principais: string[] | undefined, campos: Campo[], limite = 6): Campo[] {
  const comValor = campos.filter(temValor);
  const escolhidos = (principais ?? [])
    .map((id) => comValor.find((c) => c.indicador === id))
    .filter((c): c is Campo => !!c);
  return (escolhidos.length ? escolhidos : comValor).slice(0, limite);
}

export type View = 'lista' | 'mapa' | 'mercado';
export type Navigate = (id: string, view: View, uf?: string) => void;
export type State = { sigla_uf: string; nome: string };
export const field = 'border border-rule py-2 px-3 text-sm bg-white max-w-full min-w-0';
export const norm = (s: string) =>
  s
    .toLocaleLowerCase('pt-BR')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
export const preset = [
  ['aberturas_12m_por_mil_hab', 'Novas empresas', 100000],
  ['indice_poder_consumo', 'Poder de consumo', 100000],
  ['massa_renda_mensal_rs', 'Tamanho do mercado', 0],
  ['renda_media_responsavel', 'Renda média', 50000],
  ['caged_var_pct_12m', 'Emprego formal', 100000],
  ['estab_ativos', 'Empresas por habitante', 100000],
] as const;
