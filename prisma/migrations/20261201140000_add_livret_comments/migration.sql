-- Commentaires généraux du livret d'apprentissage, par élève / période / partie (école ou entreprise)
CREATE TABLE IF NOT EXISTS "LivretComment" (
    "id" TEXT NOT NULL,
    "comment" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "studentId" TEXT NOT NULL,
    "semesterId" TEXT NOT NULL,
    "authorId" TEXT,

    CONSTRAINT "LivretComment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "LivretComment_studentId_semesterId_category_key" ON "LivretComment"("studentId", "semesterId", "category");
CREATE INDEX IF NOT EXISTS "LivretComment_semesterId_idx" ON "LivretComment"("semesterId");

ALTER TABLE "LivretComment" ADD CONSTRAINT "LivretComment_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LivretComment" ADD CONSTRAINT "LivretComment_semesterId_fkey" FOREIGN KEY ("semesterId") REFERENCES "Semester"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LivretComment" ADD CONSTRAINT "LivretComment_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
