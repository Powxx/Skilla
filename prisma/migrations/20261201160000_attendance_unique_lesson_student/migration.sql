-- Un seul émargement par élève et par cours.
-- 1) Supprime les doublons existants en gardant la ligne la plus "travaillée" :
--    confirmée par l'administration d'abord, puis avec un motif, puis la plus récente (id le plus grand).
DELETE FROM "Attendance" a
USING (
  SELECT id,
         ROW_NUMBER() OVER (
           PARTITION BY "lessonId", "studentId"
           ORDER BY "isConfirmed" DESC, ("reason" IS NOT NULL) DESC, id DESC
         ) AS rn
  FROM "Attendance"
) d
WHERE a.id = d.id AND d.rn > 1;

-- 2) Contrainte d'unicité
CREATE UNIQUE INDEX IF NOT EXISTS "Attendance_lessonId_studentId_key" ON "Attendance"("lessonId", "studentId");
