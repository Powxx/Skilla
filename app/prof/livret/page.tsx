import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth-options";
import { redirect } from "next/navigation";
import prisma from "@/lib/prisma";
import { loadLivretsForStudents } from "@/lib/livret-data";
import ProfLivretClient from "./prof-livret-client";

export const dynamic = 'force-dynamic';

export default async function ProfLivretPage({ searchParams }: { searchParams: Promise<{ studentId?: string, semesterId?: string }> }) {
  const { studentId: studentIdParam, semesterId: semesterIdParam } = await searchParams;
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session.user.role !== "TEACHER" && session.user.role !== "ADMIN" && session.user.role !== "SUPER_ADMIN")) {
    redirect("/login");
  }

  // Habilitation (lue en base en cas de changement sans reconnexion) + compte prof lié des admins, en une requête
  const [dbUser, semesters] = await Promise.all([
    prisma.user.findUnique({
      where: { id: session.user.id },
      select: { canAccessLivrets: true, role: true, linkedTeacherId: true }
    }),
    prisma.semester.findMany({ orderBy: { startDate: 'desc' }, include: { schoolYear: { select: { name: true } } } })
  ]);
  if (session.user.role === "TEACHER" && !dbUser?.canAccessLivrets) {
    redirect("/prof?access=denied");
  }
  const isAdmin = dbUser?.role === "ADMIN" || dbUser?.role === "SUPER_ADMIN";
  const effectiveTeacherId = isAdmin && dbUser?.linkedTeacherId ? dbUser.linkedTeacherId : session.user.id;

  // Élèves des classes où j'enseigne
  const teacherClasses = await prisma.lesson.findMany({
    where: { teacherId: effectiveTeacherId, isFreeLesson: false },
    select: { classId: true },
    distinct: ['classId'],
  });
  const classIds = teacherClasses.map(l => l.classId).filter((id): id is string => !!id);

  const students = classIds.length
    ? await prisma.user.findMany({
        where: { classId: { in: classIds }, role: "STUDENT", isActive: true },
        select: { id: true, firstName: true, lastName: true, classId: true, class: { select: { name: true } } },
        orderBy: { lastName: 'asc' }
      })
    : [];

  const semesterId = semesterIdParam && semesters.some(s => s.id === semesterIdParam) ? semesterIdParam : semesters[0]?.id;
  const studentId = studentIdParam && students.some(s => s.id === studentIdParam) ? studentIdParam : students[0]?.id;

  if (!studentId || !semesterId) {
     return (
        <div className="p-12 text-center text-slate-500 italic">
          Aucun élève ou semestre disponible pour afficher le livret.
        </div>
     );
  }

  // Livrets de tous mes élèves pour la période : le changement d'élève se fait ensuite sans recharger la page
  const livrets = await loadLivretsForStudents(students, 'SCHOOL', semesterId);

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-3xl font-black text-slate-900">Livret d'Apprentissage — École</h1>
        <p className="text-sm text-slate-500 font-medium">Évaluation des compétences académiques de vos élèves.</p>
      </header>

      <ProfLivretClient
        students={students.map(s => ({ id: s.id, name: `${(s.lastName || '').toUpperCase()} ${s.firstName || ''}`, className: s.class?.name }))}
        livrets={livrets}
        initialStudentId={studentId}
        selectedSemesterId={semesterId}
        semesters={semesters}
        category="SCHOOL"
      />
    </div>
  );
}
