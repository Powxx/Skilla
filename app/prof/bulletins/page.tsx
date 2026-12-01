import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth-options";
import { redirect } from "next/navigation";
import prisma from "@/lib/prisma";
import ClassCards from "@/components/report-cards/class-cards";
import { getClassBulletinSummaries, getTeacherSubjectsByClass } from "@/lib/report-cards";
import { getEffectiveTeacherId } from "@/lib/teacher-utils";

export const dynamic = "force-dynamic";

export default async function ProfBulletinsPage({
  searchParams,
}: {
  searchParams: Promise<{ semester?: string }>;
}) {
  const session = await getServerSession(authOptions);
  const role = String(session?.user?.role);
  if (!session?.user?.id || (role !== "TEACHER" && role !== "ADMIN" && role !== "SUPER_ADMIN")) {
    redirect("/login");
  }

  const { semester } = await searchParams;
  const teacherId = await getEffectiveTeacherId(session.user.id);
  const [semesters, teacherSubjects] = await Promise.all([
    prisma.semester.findMany({ orderBy: { startDate: "desc" }, include: { schoolYear: { select: { name: true } } } }),
    getTeacherSubjectsByClass(teacherId),
  ]);
  const semesterId = semesters.find((s) => s.id === semester)?.id ?? semesters[0]?.id;

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <header>
        <h1 className="text-3xl font-black tracking-tight text-slate-900">Bulletins</h1>
        <p className="mt-2 font-medium text-slate-500">
          Sélectionnez une classe pour saisir vos appréciations dans les matières que vous enseignez.
        </p>
      </header>

      {!semesterId ? (
        <div className="rounded-3xl border border-dashed border-slate-200 bg-white p-12 text-center text-sm italic text-slate-400">
          Aucun semestre configuré.
        </div>
      ) : (
        <ClassCards
          mode="teacher"
          basePath="/prof/bulletins"
          semesterId={semesterId}
          semesters={semesters.map((s) => ({ id: s.id, name: s.name, schoolYear: s.schoolYear?.name ?? null }))}
          classes={await getClassBulletinSummaries(semesterId, teacherSubjects)}
        />
      )}
    </div>
  );
}
