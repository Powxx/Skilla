/** Niveaux d'évaluation d'une compétence dans le livret d'apprentissage. */
export const LIVRET_NOT_APPLICABLE = 0;
export const LIVRET_DEFAULT_LEVEL = 1;

export type LivretLevelInfo = { label: string; short: string; color: string; bg: string; bar: string };

export const LIVRET_LEVELS: Record<number, LivretLevelInfo> = {
  0: { label: "Non applicable / non effectué", short: "N/A", color: "text-slate-600", bg: "bg-slate-100 border-slate-200", bar: "bg-slate-300" },
  1: { label: "Non acquis", short: "Non acquis", color: "text-red-700", bg: "bg-red-50 border-red-100", bar: "bg-red-500" },
  2: { label: "En cours d'acquisition", short: "En cours", color: "text-amber-700", bg: "bg-amber-50 border-amber-100", bar: "bg-amber-500" },
  3: { label: "Acquis", short: "Acquis", color: "text-emerald-700", bg: "bg-emerald-50 border-emerald-100", bar: "bg-emerald-500" },
};

/** Ordre d'affichage des choix (le « non applicable » en dernier). */
export const LIVRET_LEVEL_CHOICES = [1, 2, 3, 0] as const;

/** Niveau stocké → niveau affiché (0 est une valeur valide, ne pas utiliser `||`). */
export function livretLevel(level: number | null | undefined): number {
  return typeof level === "number" && level in LIVRET_LEVELS ? level : LIVRET_DEFAULT_LEVEL;
}

export const LIVRET_COMMENT_MAX_LENGTH = 3000;
