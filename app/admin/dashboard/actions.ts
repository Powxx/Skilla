"use server";

import { revalidateTag } from "next/cache";
import { getAdminSession } from "@/lib/authz";
import { ADMIN_DASHBOARD_CACHE_TAG } from "@/lib/admin-dashboard-data";

/**
 * Force le recalcul des indicateurs de la Tour de Contrôle : le cache expire immédiatement,
 * la prochaine requête recalcule les données (pas de contenu périmé servi).
 */
export async function refreshAdminDashboard(): Promise<void> {
  const session = await getAdminSession();
  if (!session) throw new Error("Non autorisé");
  revalidateTag(ADMIN_DASHBOARD_CACHE_TAG, { expire: 0 });
}
