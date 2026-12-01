import prisma from "@/lib/prisma";
import { lessonsInChargeWhere } from "@/lib/teacher-access";

/**
 * Données des bulletins semestriels : moyennes, appréciations par matière et périmètre
 * des professeurs (matières qu'ils assurent dans une classe).
 */

export interface BulletinSubjectRow {
  subjectId: string;
  subjectName: string;
  teacherNames: string;
  average: number | null;
  classAverage: number | null;
  appraisal: string;
  isDispensed: boolean;
}

export interface BulletinData {
  subjects: BulletinSubjectRow[];
  generalAppraisal: string;
  distinction: string;
  isValidated: boolean;
}

function formatName(u: { firstName: string | null; lastName: string | null }) {
  return `${(u.lastName || "").toUpperCase()} ${u.firstName || ""}`.trim();
}

/** Classes dans lesquelles l'enseignant assure au moins un cours (titulaire non remplacé ou remplaçant). */
export async function getTeacherClassIds(teacherId: string): Promise<string[]> {
  const lessons = await prisma.lesson.findMany({
    where: { isFreeLesson: false, ...lessonsInChargeWhere(teacherId) },
    select: { classId: true },
    distinct: ["classId"],
  });
  return lessons.map((l) => l.classId);
}

/** Matières que l'enseignant assure dans une classe donnée. */
export async function getTeacherSubjectIdsForClass(teacherId: string, classId: string): Promise<string[]> {
  const lessons = await prisma.lesson.findMany({
    where: { classId, isFreeLesson: false, subjectId: { not: null }, ...lessonsInChargeWhere(teacherId) },
    select: { subjectId: true },
    distinct: ["subjectId"],
  });
  return lessons.map((l) => l.subjectId).filter((id): id is string => Boolean(id));
}

/** Matières par classe assurées par l'enseignant (pour les vues d'ensemble). */
export async function getTeacherSubjectsByClass(teacherId: string): Promise<Map<string, Set<string>>> {
  const lessons = await prisma.lesson.findMany({
    where: { isFreeLesson: false, subjectId: { not: null }, ...lessonsInChargeWhere(teacherId) },
    select: { classId: true, subjectId: true },
    distinct: ["classId", "subjectId"],
  });
  const map = new Map<string, Set<string>>();
  for (const l of lessons) {
    if (!l.subjectId) continue;
    if (!map.has(l.classId)) map.set(l.classId, new Set());
    map.get(l.classId)!.add(l.subjectId);
  }
  return map;
}

/** Construit le bulletin d'un élève pour un semestre. */
export async function buildBulletin(studentId: string, classId: string, semesterId: string): Promise<BulletinData> {
  const [classGrades, dispensations, classLessons, appraisals, reportCard] = await Promise.all([
    prisma.grade.findMany({
      where: { semesterId, student: { classId } },
      select: { studentId: true, subjectId: true, value: true, coefficient: true, comment: true, subject: { select: { name: true } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.dispensation.findMany({ where: { studentId }, select: { subjectId: true } }),
    prisma.lesson.findMany({
      where: { classId, isFreeLesson: false, subjectId: { not: null } },
      select: {
        subjectId: true,
        subject: { select: { name: true } },
        teacher: { select: { firstName: true, lastName: true } },
        substitute: { select: { firstName: true, lastName: true } },
      },
      distinct: ["subjectId", "teacherId", "substituteId"],
    }),
    prisma.subjectAppraisal.findMany({ where: { studentId, semesterId }, select: { subjectId: true, comment: true } }),
    prisma.reportCard.findUnique({
      where: { studentId_semesterId: { studentId, semesterId } },
      select: { generalAppraisal: true, distinction: true },
    }),
  ]);

  const dispensed = new Set(dispensations.map((d) => d.subjectId));
  const appraisalBySubject = new Map(appraisals.map((a) => [a.subjectId, a.comment]));

  const subjects = new Map<string, { name: string; teachers: Set<string> }>();
  for (const l of classLessons) {
    if (!l.subjectId || !l.subject) continue;
    if (!subjects.has(l.subjectId)) subjects.set(l.subjectId, { name: l.subject.name, teachers: new Set() });
    const inCharge = l.substitute ?? l.teacher;
    if (inCharge) subjects.get(l.subjectId)!.teachers.add(formatName(inCharge));
  }

  const classStats = new Map<string, { sum: number; coef: number }>();
  const studentStats = new Map<string, { sum: number; coef: number; comments: string[] }>();
  for (const g of classGrades) {
    const coef = g.coefficient || 1;
    const cs = classStats.get(g.subjectId) ?? { sum: 0, coef: 0 };
    cs.sum += g.value * coef;
    cs.coef += coef;
    classStats.set(g.subjectId, cs);

    if (g.studentId === studentId) {
      if (!subjects.has(g.subjectId)) subjects.set(g.subjectId, { name: g.subject.name, teachers: new Set() });
      const ss = studentStats.get(g.subjectId) ?? { sum: 0, coef: 0, comments: [] };
      ss.sum += g.value * coef;
      ss.coef += coef;
      if (g.comment) ss.comments.push(g.comment);
      studentStats.set(g.subjectId, ss);
    }
  }

  const rows: BulletinSubjectRow[] = [...subjects.entries()].map(([subjectId, s]) => {
    const isDispensed = dispensed.has(subjectId);
    const ss = studentStats.get(subjectId);
    const cs = classStats.get(subjectId);
    // Rétrocompatibilité : avant SubjectAppraisal, l'appréciation était stockée dans le commentaire des notes.
    const appraisal = appraisalBySubject.get(subjectId) ?? ss?.comments.join(" ; ") ?? "";
    return {
      subjectId,
      subjectName: s.name,
      teacherNames: s.teachers.size > 0 ? [...s.teachers].join(", ") : "Non assigné",
      average: isDispensed || !ss || ss.coef === 0 ? null : ss.sum / ss.coef,
      classAverage: cs && cs.coef > 0 ? cs.sum / cs.coef : null,
      appraisal: isDispensed ? "" : appraisal,
      isDispensed,
    };
  });
  rows.sort((a, b) => a.subjectName.localeCompare(b.subjectName));

  return {
    subjects: rows,
    generalAppraisal: reportCard?.generalAppraisal ?? "",
    distinction: reportCard?.distinction ?? "",
    isValidated: Boolean(reportCard),
  };
}

export interface ClassBulletinSummary {
  id: string;
  name: string;
  /** Bulletins de la période visibles par les élèves, parents et tuteurs. */
  reportCardsVisible: boolean;
  studentCount: number;
  validatedCount: number;
  /** Pour un professeur : appréciations saisies / attendues sur ses matières. */
  appraisalsDone?: number;
  appraisalsExpected?: number;
}

/** Vue d'ensemble des classes pour un semestre. `teacherSubjects` restreint aux classes/matières d'un professeur. */
export async function getClassBulletinSummaries(
  semesterId: string,
  teacherSubjects?: Map<string, Set<string>>
): Promise<ClassBulletinSummary[]> {
  const classIdFilter = teacherSubjects ? { id: { in: [...teacherSubjects.keys()] } } : {};
  const classes = await prisma.class.findMany({
    where: classIdFilter,
    select: {
      id: true,
      name: true,
      reportCardReleases: { where: { semesterId }, select: { visible: true } },
      students: { where: { role: "STUDENT", isActive: true }, select: { id: true } },
    },
    orderBy: { name: "asc" },
  });

  const studentIds = classes.flatMap((c) => c.students.map((s) => s.id));
  const [reportCards, appraisals, dispensations] = await Promise.all([
    prisma.reportCard.findMany({ where: { semesterId, studentId: { in: studentIds } }, select: { studentId: true } }),
    teacherSubjects
      ? prisma.subjectAppraisal.findMany({
          where: { semesterId, studentId: { in: studentIds } },
          select: { studentId: true, subjectId: true },
        })
      : Promise.resolve([]),
    teacherSubjects
      ? prisma.dispensation.findMany({ where: { studentId: { in: studentIds } }, select: { studentId: true, subjectId: true } })
      : Promise.resolve([]),
  ]);
  const validated = new Set(reportCards.map((r) => r.studentId));
  const appraisalKeys = new Set(appraisals.map((a) => `${a.studentId}:${a.subjectId}`));
  const dispensedKeys = new Set(dispensations.map((d) => `${d.studentId}:${d.subjectId}`));

  return classes.map((c) => {
    const summary: ClassBulletinSummary = {
      id: c.id,
      name: c.name,
      reportCardsVisible: c.reportCardReleases[0]?.visible ?? false,
      studentCount: c.students.length,
      validatedCount: c.students.filter((s) => validated.has(s.id)).length,
    };
    const subjects = teacherSubjects?.get(c.id);
    if (subjects) {
      let done = 0;
      let expected = 0;
      for (const s of c.students) {
        for (const subjectId of subjects) {
          const key = `${s.id}:${subjectId}`;
          if (dispensedKeys.has(key)) continue;
          expected++;
          if (appraisalKeys.has(key)) done++;
        }
      }
      summary.appraisalsDone = done;
      summary.appraisalsExpected = expected;
    }
    return summary;
  });
}

/** Périodes dont les bulletins sont publiés pour une classe (côté élève / parent / tuteur). */
export async function getVisibleReportCardSemesterIds(classId: string | null | undefined): Promise<Set<string>> {
  if (!classId) return new Set();
  const releases = await prisma.reportCardRelease.findMany({
    where: { classId, visible: true },
    select: { semesterId: true },
  });
  return new Set(releases.map((r) => r.semesterId));
}
