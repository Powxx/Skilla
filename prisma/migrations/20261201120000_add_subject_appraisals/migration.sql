-- Appréciations par matière sur les bulletins (saisies par les professeurs de la matière ou l'administration)
CREATE TABLE IF NOT EXISTS "SubjectAppraisal" (
    "id" TEXT NOT NULL,
    "comment" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "studentId" TEXT NOT NULL,
    "semesterId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "authorId" TEXT,

    CONSTRAINT "SubjectAppraisal_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SubjectAppraisal_studentId_semesterId_subjectId_key" ON "SubjectAppraisal"("studentId", "semesterId", "subjectId");
CREATE INDEX IF NOT EXISTS "SubjectAppraisal_semesterId_idx" ON "SubjectAppraisal"("semesterId");

ALTER TABLE "SubjectAppraisal" ADD CONSTRAINT "SubjectAppraisal_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SubjectAppraisal" ADD CONSTRAINT "SubjectAppraisal_semesterId_fkey" FOREIGN KEY ("semesterId") REFERENCES "Semester"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SubjectAppraisal" ADD CONSTRAINT "SubjectAppraisal_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SubjectAppraisal" ADD CONSTRAINT "SubjectAppraisal_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
