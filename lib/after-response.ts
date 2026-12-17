import { after } from "next/server";

/**
 * Exécute une tâche secondaire (notification, push…) après l'envoi de la réponse.
 * Sur Vercel, une promesse lancée sans `await` peut être coupée dès que la réponse part :
 * `after` garde la fonction en vie jusqu'à la fin de la tâche.
 * Hors d'une requête (script, test), la tâche est lancée directement.
 */
export function runAfterResponse(task: () => Promise<unknown>): void {
  const run = () => task().catch((err) => console.error("[runAfterResponse]", err));
  try {
    after(run);
  } catch {
    void run();
  }
}
