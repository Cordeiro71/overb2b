import { compacto } from './territory';

export type Values = {
  ids: string[];
  valores: (number | null)[];
  rotulos?: string[];
  periodo_parcial?: boolean;
  fonte?: string;
  contagens?: number[];
};
export const shades = ['#dceff4', '#a4d6e6', '#62b1d0', '#2881ae', '#105c86', '#0d384f'];
export function colors(values: Values['valores']) {
  const sorted = values
    .filter((n): n is number => n !== null && Number.isFinite(n))
    .sort((a, b) => a - b);
  const breaks = Array.from(
    new Set(
      shades
        .map((_, i) => sorted[Math.floor((sorted.length * i) / shades.length)])
        .filter((n) => n !== undefined),
    ),
  );
  const palette = breaks.map(
    (_, i) =>
      shades[breaks.length === 1 ? 3 : Math.round((i * (shades.length - 1)) / (breaks.length - 1))],
  );
  return {
    breaks,
    palette,
    fill: (n: number | null | undefined) =>
      n == null ? '#dfdfdd' : palette[breaks.findLastIndex((b) => b <= n)] || '#dfdfdd',
  };
}
export function Legend({ scale, label }: { scale: ReturnType<typeof colors>; label: string }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-2 items-center my-2 text-xs text-muted">
      <span>{label}</span>
      {scale.breaks.map((b, i) => (
        <span className="flex items-center gap-1" key={b}>
          <span className="w-4 h-3" style={{ background: scale.palette[i] }} />≥ {compacto(b)}
        </span>
      ))}
      <span className="flex gap-1 items-center">
        <span className="w-4 h-3 bg-line" />
        Sem dado
      </span>
    </div>
  );
}
