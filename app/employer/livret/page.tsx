import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth-options";
import { redirect } from "next/navigation";
import prisma from "@/lib/prisma";
import { loadLivretsForStudents } from "@/lib/livret-data";
import ProfLivretClient from "@/app/prof/livret/prof-livret-client";

export const dynamic = 'force-dynamic';

export default async function EmployerLivretPage({
  searchParams
}: {
  searchParams: Promise<{ studentId?: string, semesterId?: string }>
}) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || session.user.role !== "COMPANY_TUTOR") {
    redirect("/login");
  }

  const { studentId: studentIdParam, semesterId: semesterIdParam } = await searchParams;

  const [contracts, semesters] = await Promise.all([
    prisma.companyContract.findMany({
      where: { tutorId: session.user.id },
      select: {
        type: true,
        student: { select: { id: true, firstName: true, lastName: true, classId: true, class: { select: { name: true } } } }
      }
    }),
    prisma.semester.findMany({ orderBy: { startDate: 'desc' }, include: { schoolYear: { select: { name: true } } } })
  ]);

  // Un élève peut avoir plusieurs contrats avec le même tuteur : il suffit qu'un soit en apprentissage
  const studentsById = new Map<string, { id: string; name: string; className?: string; classId: string | null; isApprentice: boolean }>();
  for (const c of contracts) {
    const prev = studentsById.get(c.student.id);
    studentsById.set(c.student.id, {
      id: c.student.id,
      name: `${(c.student.lastName || '').toUpperCase()} ${c.student.firstName || ''}`,
      className: c.student.class?.name,
      classId: c.student.classId,
      isApprentice: (prev?.isApprentice ?? false) || c.type === "APPRENTICESHIP",
    });
  }
  const students = [...studentsById.values()];
  if (students.length === 0) redirect("/employer");

  const studentId = studentIdParam && studentsById.has(studentIdParam) ? studentIdParam : students[0].id;
  const semesterId = semesterIdParam && semesters.some(s => s.id === semesterIdParam) ? semesterIdParam : semesters[0]?.id;

  if (!semesterId) {
     return (
        <div className="p-12 text-center text-slate-500 italic">
          Aucun semestre disponible.
        </div>
     );
  }

  // Le livret d'apprentissage est réservé aux alternants
  const livrets = await loadLivretsForStudents(students.filter(s => s.isApprentice), 'ENTERPRISE', semesterId);

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-3xl font-black text-slate-900">Livret d'Apprentissage — Entreprise</h1>
        <p className="text-sm text-slate-500 font-medium">Évaluation des compétences professionnelles de vos alternants.</p>
      </header>

      <ProfLivretClient
        students={students.map(s => ({ id: s.id, name: s.name, className: s.className }))}
        livrets={livrets}
        initialStudentId={studentId}
        selectedSemesterId={semesterId}
        semesters={semesters}
        category="ENTERPRISE"
      />
    </div>
  );
}
