'use client';
export default function Failure({ reset }: { error: Error; reset: () => void }) {
  return (
    <div role="alert" className="py-14 space-y-4">
      <h1 className="section-title">Esta tela encontrou um erro</h1>
      <p className="text-sm text-copy">Seus dados estão salvos. Tente abrir de novo.</p>
      <button className="btn" onClick={reset}>
        Tentar novamente
      </button>
    </div>
  );
}
