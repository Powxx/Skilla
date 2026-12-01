/**
 * Squelette générique affiché instantanément pendant la navigation entre pages des portails.
 * Rendu dans le <main> du layout (sidebar et header restent affichés et interactifs).
 */
export default function PageLoadingSkeleton() {
  return (
    <div className="flex flex-col gap-6 animate-pulse" aria-busy="true" aria-live="polite">
      <span className="sr-only">Chargement…</span>
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-2">
          <div className="h-7 w-56 bg-slate-200 rounded-xl" />
          <div className="h-3 w-40 bg-slate-100 rounded" />
        </div>
        <div className="flex gap-2">
          <div className="h-9 w-28 bg-slate-100 rounded-xl" />
          <div className="h-9 w-28 bg-slate-200 rounded-xl" />
        </div>
      </header>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-24 bg-white border border-slate-100 rounded-2xl" />
        ))}
      </div>

      <div className="bg-white border border-slate-100 rounded-2xl p-4 space-y-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="h-10 bg-slate-50 rounded-xl" />
        ))}
      </div>
    </div>
  );
}
