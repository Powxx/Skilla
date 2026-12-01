-- Visibilité des bulletins par classe ET par période (semestre)
CREATE TABLE IF NOT EXISTS "ReportCardRelease" (
    "id" TEXT NOT NULL,
    "visible" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "classId" TEXT NOT NULL,
    "semesterId" TEXT NOT NULL,

    CONSTRAINT "ReportCardRelease_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ReportCardRelease_classId_semesterId_key" ON "ReportCardRelease"("classId", "semesterId");

ALTER TABLE "ReportCardRelease" ADD CONSTRAINT "ReportCardRelease_classId_fkey" FOREIGN KEY ("classId") REFERENCES "Class"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReportCardRelease" ADD CONSTRAINT "ReportCardRelease_semesterId_fkey" FOREIGN KEY ("semesterId") REFERENCES "Semester"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Reprise de l'existant : chaque période existante hérite de la visibilité actuelle de la classe
INSERT INTO "ReportCardRelease" ("id", "visible", "updatedAt", "classId", "semesterId")
SELECT gen_random_uuid()::text, c."reportCardsVisible", CURRENT_TIMESTAMP, c."id", s."id"
FROM "Class" c CROSS JOIN "Semester" s
ON CONFLICT ("classId", "semesterId") DO NOTHING;
