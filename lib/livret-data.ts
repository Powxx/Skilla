import prisma from "@/lib/prisma";
import { livretLevel } from "@/lib/livret";

export type LivretCategory = "SCHOOL" | "ENTERPRISE";

export type LivretStudentData = {
  evaluations: { id: string; name: string; level: number; category: LivretCategory; lastUpdated: string }[];
  comment: string;
};

/**
 * Charge en une fois (3 requêtes parallèles) le livret d'une partie pour plusieurs élèves sur une période,
 * afin de pouvoir passer d'un élève à l'autre côté client sans aller-retour serveur.
 */
export async function loadLivretsForStudents(
  students: { id: string; classId: string | null }[],
  category: LivretCategory,
  semesterId: string
): Promise<Record<string, LivretStudentData>> {
  const studentIds = students.map((s) => s.id);
  const classIds = [...new Set(students.map((s) => s.classId).filter((id): id is string => !!id))];
  if (studentIds.length === 0) return {};

  const [classComps, evaluations, comments] = await Promise.all([
    classIds.length
      ? prisma.classCompetency.findMany({
          where: { classId: { in: classIds }, category },
          select: { id: true, name: true, classId: true },
          orderBy: { name: "asc" },
        })
      : Promise.resolve([]),
    prisma.evaluation.findMany({
      where: { studentId: { in: studentIds }, category, semesterId },
      select: { id: true, studentId: true, competency: true, level: true },
    }),
    prisma.livretComment.findMany({
      where: { studentId: { in: studentIds }, category, semesterId },
      select: { studentId: true, comment: true },
    }),
  ]);

  const evalByKey = new Map(evaluations.map((e) => [`${e.studentId}|${e.competency}`, e]));
  const commentByStudent = new Map(comments.map((c) => [c.studentId, c.comment]));

  const result: Record<string, LivretStudentData> = {};
  for (const s of students) {
    result[s.id] = {
      evaluations: classComps
        .filter((cc) => cc.classId === s.classId)
        .map((cc) => {
          const existing = evalByKey.get(`${s.id}|${cc.name}`);
          return {
            id: cc.id,
            name: cc.name,
            level: livretLevel(existing?.level),
            category,
            lastUpdated: existing?.id || "new",
          };
        }),
      comment: commentByStudent.get(s.id) ?? "",
    };
  }
  return result;
}
