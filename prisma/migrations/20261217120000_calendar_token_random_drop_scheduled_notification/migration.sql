-- Jeton calendrier : valeur par défaut aléatoire générée par Postgres (remplace le cuid() côté Prisma,
-- en partie prévisible). Les jetons existants ne sont pas modifiés pour ne pas couper les abonnements en place.
ALTER TABLE "User" ALTER COLUMN "calendarToken" SET DEFAULT replace(((gen_random_uuid())::text || (gen_random_uuid())::text), '-'::text, ''::text);

-- Notifications programmées : fonctionnalité jamais implémentée (aucune création ni envoi dans le code).
DROP TABLE IF EXISTS "ScheduledNotification";
