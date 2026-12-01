import { notFound, redirect } from "next/navigation";
import prisma from "@/lib/prisma";
import { buildBulletin, getTeacherSubjectIdsForClass } from "@/lib/report-cards";
import BulletinView, { type BulletinStudent } from "./bulletin-view";

interface Props {
  mode: "admin" | "teacher";
  basePath: string;
  classId: string;
  semester?: string;
  student?: string;
  /** Requis en mode professeur : restreint l'édition à ses matières. */
  teacherId?: string;
}

/** Page serveur d'un bulletin : charge la classe, ses élèves, l'élève courant et ses données. */
export default async function BulletinPage({ mode, basePath, classId, semester, student, teacherId }: Props) {
  const [cls, semesters] = await Promise.all([
    prisma.class.findUnique({
      where: { id: classId },
      select: {
        id: true,
        name: true,
        students: {
          where: { role: "STUDENT", isActive: true },
          select: { id: true, firstName: true, lastName: true },
          orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
        },
      },
    }),
    prisma.semester.findMany({ orderBy: { startDate: "desc" }, include: { schoolYear: { select: { name: true } } } }),
  ]);
  if (!cls) notFound();

  const semesterId = semesters.find((s) => s.id === semester)?.id ?? semesters[0]?.id;
  if (!semesterId) redirect(basePath);

  if (cls.students.length === 0) {
    return (
      <div className="rounded-3xl border border-dashed border-slate-200 bg-white p-12 text-center text-sm italic text-slate-400">
        Aucun élève actif dans la classe {cls.name}.
      </div>
    );
  }

  const editableSubjectIds =
    mode === "teacher" && teacherId ? await getTeacherSubjectIdsForClass(teacherId, classId) : null;

  const studentIds = cls.students.map((s) => s.id);
  let doneIds: Set<string>;
  if (editableSubjectIds) {
    const [appraisals, dispensations] = await Promise.all([
      prisma.subjectAppraisal.findMany({
        where: { semesterId, studentId: { in: studentIds }, subjectId: { in: editableSubjectIds } },
        select: { studentId: true, subjectId: true },
      }),
      prisma.dispensation.findMany({
        where: { studentId: { in: studentIds }, subjectId: { in: editableSubjectIds } },
        select: { studentId: true, subjectId: true },
      }),
    ]);
    const filled = new Set([...appraisals, ...dispensations].map((a) => `${a.studentId}:${a.subjectId}`));
    doneIds = new Set(
      studentIds.filter(
        (sid) => editableSubjectIds.length > 0 && editableSubjectIds.every((sub) => filled.has(`${sid}:${sub}`))
      )
    );
  } else {
    const rcs = await prisma.reportCard.findMany({
      where: { semesterId, studentId: { in: studentIds } },
      select: { studentId: true },
    });
    doneIds = new Set(rcs.map((r) => r.studentId));
  }

  const students: BulletinStudent[] = cls.students.map((s) => ({
    id: s.id,
    name: `${(s.lastName || "").toUpperCase()} ${s.firstName || ""}`.trim(),
    done: doneIds.has(s.id),
  }));
  const studentId = students.find((s) => s.id === student)?.id ?? students[0].id;
  const bulletin = await buildBulletin(studentId, classId, semesterId);

  return (
    <BulletinView
      key={`${studentId}:${semesterId}`}
      mode={mode}
      basePath={basePath}
      classId={classId}
      className={cls.name}
      semesters={semesters.map((s) => ({ id: s.id, name: s.name, schoolYear: s.schoolYear?.name ?? null }))}
      semesterId={semesterId}
      students={students}
      studentId={studentId}
      bulletin={bulletin}
      editableSubjectIds={editableSubjectIds}
    />
  );
}
