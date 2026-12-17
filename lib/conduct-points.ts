/** Capital de points de conduite d'un élève (plafond). */
export const MAX_CONDUCT_POINTS = 100;

/**
 * Retrait de points : le total ne descend pas sous 0.
 * `deducted` est le nombre de points réellement retirés, à restituer tel quel si la sanction est supprimée.
 */
export function applyDeduction(current: number, cost: number): { newPoints: number; deducted: number } {
  const newPoints = Math.max(0, current - Math.max(0, cost));
  return { newPoints, deducted: current - newPoints };
}

/** Restitution des points réellement retirés, sans dépasser le plafond. */
export function applyRestoration(current: number, deducted: number): { newPoints: number; restored: number } {
  const newPoints = Math.min(MAX_CONDUCT_POINTS, current + Math.max(0, deducted));
  return { newPoints, restored: newPoints - current };
}
