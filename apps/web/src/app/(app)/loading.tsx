export default function Loading() {
  return (
    <div className="space-y-6" role="status" aria-label="Abrindo">
      <div className="h-9 w-56 animate-pulse bg-soft" />
      <div className="h-11 w-full animate-pulse bg-soft" />
      <div className="h-64 w-full animate-pulse bg-soft" />
    </div>
  );
}
