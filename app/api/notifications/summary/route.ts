import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth-options";
import { getNotifications, getUnreadCount } from "@/app/actions/notifications";
import { getUnreadChatCount } from "@/app/actions/chat";

/**
 * Point de polling léger (GET) pour la cloche de notifications et le badge de messagerie.
 * Remplace les appels de server actions périodiques : côté client, Next.js exécute les server actions
 * une par une, si bien que le polling retardait les actions déclenchées par l'utilisateur.
 *
 * Query : `?notifications=1` pour inclure la liste des 20 dernières notifications,
 * `?scope=chat` pour ne renvoyer que le compteur de messages non lus.
 */
export async function GET(request: Request) {
  const session = await getServerSession(authOptions);
  const userId = session?.user?.id;
  if (!userId) {
    return Response.json({ error: "Non authentifié" }, { status: 401 });
  }

  const params = new URL(request.url).searchParams;
  const includeList = params.get("notifications") === "1";
  const chatOnly = params.get("scope") === "chat";

  const [notifications, unreadCount, unreadChatCount] = await Promise.all([
    includeList && !chatOnly ? getNotifications(userId) : Promise.resolve(undefined),
    chatOnly ? Promise.resolve(undefined) : getUnreadCount(userId),
    getUnreadChatCount(),
  ]);

  return Response.json(
    { notifications, unreadCount, unreadChatCount },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
