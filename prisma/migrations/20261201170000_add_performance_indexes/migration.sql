-- Index de performance : clés étrangères et filtres fréquents non indexés (Postgres n'indexe pas les FK automatiquement)
CREATE INDEX IF NOT EXISTS "Dispensation_subjectId_idx" ON "Dispensation"("subjectId");
CREATE INDEX IF NOT EXISTS "User_classId_idx" ON "User"("classId");
CREATE INDEX IF NOT EXISTS "Lesson_substituteId_idx" ON "Lesson"("substituteId");
CREATE INDEX IF NOT EXISTS "Lesson_isAttendanceValidated_isCancelled_startTime_idx" ON "Lesson"("isAttendanceValidated", "isCancelled", "startTime");
CREATE INDEX IF NOT EXISTS "SubstitutionRequest_status_idx" ON "SubstitutionRequest"("status");
CREATE INDEX IF NOT EXISTS "SubstitutionRequest_lessonId_idx" ON "SubstitutionRequest"("lessonId");
