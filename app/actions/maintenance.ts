"use server";

import { authOptions } from "@/lib/auth-options";
import { hasAdminPermission, permissionDeniedMessage } from "@/lib/authz";
import { getServerSession } from "next-auth/next";
import { deleteOldNotifications } from "@/lib/notifications";
import { revalidatePath } from "next/cache";

/**
 * Nettoie les notifications plus vieilles qu'un mois.
 * Utilisable manuellement depuis l'interface admin.
 */
export async function cleanupOldNotifications() {
  const session = await getServerSession(authOptions);
  
  if (!hasAdminPermission(session?.user, "canManageSettings")) {
    return { ok: false, error: permissionDeniedMessage("canManageSettings") };
  }

  try {
    const count = await deleteOldNotifications();

    revalidatePath("/admin/settings");
    return { ok: true, count };
  } catch (error: any) {
    console.error("ERREUR CLEANUP NOTIFS:", error);
    return { ok: false, error: error.message };
  }
}
