export function monthsAgo(ref: string, n: number) {
  return new Date(Date.UTC(+ref.slice(0, 4), +ref.slice(5, 7) - n, 1)).toISOString().slice(0, 10);
}
