import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth-options";
import { redirect } from "next/navigation";
import prisma from "@/lib/prisma";
import { livretLevel } from "@/lib/livret";
import ProfLivretClient from "./prof-livret-client";

import { getEffectiveTeacherId } from "@/lib/teacher-utils";

export const dynamic = 'force-dynamic';

export default async function ProfLivretPage({ searchParams }: { searchParams: Promise<{ studentId?: string, semesterId?: string }> }) {
  const { studentId: studentIdParam, semesterId: semesterIdParam } = await searchParams;
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session.user.role !== "TEACHER" && session.user.role !== "ADMIN" && session.user.role !== "SUPER_ADMIN")) {
    redirect("/login");
  }

  const effectiveTeacherId = await getEffectiveTeacherId(session.user.id);

  // Vérification DB directe en cas de changement d'habilitation sans reconnexion
  const dbUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { canAccessLivrets: true, role: true }
  });
  if (session.user.role === "TEACHER" && !dbUser?.canAccessLivrets) {
    redirect("/prof?access=denied");
  }

  // 1. Get my students (those in my classes) and semesters
  const teacherLessons = await prisma.lesson.findMany({
    where: { teacherId: effectiveTeacherId, isFreeLesson: false },
    select: { classId: true }
  });
  const classIds = [...new Set(teacherLessons.map(l => l.classId))];

  const [students, semesters] = await Promise.all([
    prisma.user.findMany({
      where: { classId: { in: classIds }, role: "STUDENT", isActive: true },
      select: { id: true, firstName: true, lastName: true, classId: true, class: { select: { name: true } } },
      orderBy: { lastName: 'asc' }
    }),
    prisma.semester.findMany({ orderBy: { startDate: 'desc' }, include: { schoolYear: { select: { name: true } } } })
  ]);

  const studentId = (studentIdParam && students.some(s => s.id === studentIdParam) ? studentIdParam : undefined) || (students.length > 0 ? students[0].id : undefined);
  const semesterId = semesterIdParam || (semesters.length > 0 ? semesters[0].id : undefined);
  
  if (!studentId || !semesterId) {
     return (
        <div className="p-12 text-center text-slate-500 italic">
          Aucun élève ou semestre disponible pour afficher le livret.
        </div>
     );
  }
  
  // 2. Get the student's class competencies (SCHOOL only)
  const student = students.find(s => s.id === studentId);
  const classId = (student as any)?.classId;

  const [classComps, evaluations, livretComment] = await Promise.all([
    classId ? prisma.classCompetency.findMany({ where: { classId, category: 'SCHOOL' } }) : [],
    studentId ? prisma.evaluation.findMany({ where: { studentId, category: 'SCHOOL', semesterId } }) : [],
    prisma.livretComment.findUnique({ where: { studentId_semesterId_category: { studentId, semesterId, category: 'SCHOOL' } } })
  ]);

  // Combine: if evaluation exists, use its level. Otherwise use class competency name with level 1.
  const mergedEvaluations = classComps.map(cc => {
    const existing = evaluations.find(e => e.competency === cc.name);
    return {
      id: cc.id,
      name: cc.name,
      level: livretLevel(existing?.level),
      category: 'SCHOOL',
      lastUpdated: existing?.id || 'new'
    };
  });

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-3xl font-black text-slate-900">Livret d'Apprentissage — École</h1>
        <p className="text-sm text-slate-500 font-medium">Évaluation des compétences académiques pour {(student?.lastName || '').toUpperCase()} {student?.firstName}.</p>
      </header>

      <ProfLivretClient 
        students={students.map(s => ({ id: s.id, name: `${(s.lastName || '').toUpperCase()} ${s.firstName || ''}`, className: s.class?.name }))}
        initialEvaluations={mergedEvaluations}
        initialComment={livretComment?.comment ?? ''}
        selectedStudentId={studentId}
        selectedSemesterId={semesterId}
        semesters={semesters}
        category="SCHOOL"
      />
    </div>
  );
}
