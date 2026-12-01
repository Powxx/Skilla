import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth-options";
import prisma from "@/lib/prisma";
import { getConversations, getMessages } from "@/app/actions/chat";

/**
 * Point de polling (GET) de la messagerie : messages de la conversation ouverte + liste des conversations.
 * Marque les messages reçus comme lus uniquement s'il y en a, sans invalider le cache de la page
 * (l'ancien polling appelait `markAsRead` + `revalidatePath` toutes les 5 s, ce qui re-rendait /messages).
 */
export async function GET(request: Request) {
  const session = await getServerSession(authOptions);
  const userId = session?.user?.id;
  if (!userId) {
    return Response.json({ error: "Non authentifié" }, { status: 401 });
  }

  const conversationId = new URL(request.url).searchParams.get("conversationId");

  try {
    const [messages, conversations] = await Promise.all([
      conversationId ? getMessages(conversationId) : Promise.resolve(undefined),
      getConversations(),
    ]);

    // getMessages a vérifié que l'utilisateur participe à la conversation
    if (conversationId && messages?.some((m) => !m.isRead && m.senderId !== userId)) {
      await prisma.chatMessage.updateMany({
        where: { conversationId, senderId: { not: userId }, isRead: false },
        data: { isRead: true },
      });
    }

    return Response.json(
      { messages, conversations },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Erreur";
    return Response.json({ error: message }, { status: 400 });
  }
}
