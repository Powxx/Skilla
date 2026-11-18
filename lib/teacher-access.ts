import prisma from "@/lib/prisma";
import { getEffectiveTeacherId } from "@/lib/teacher-utils";

/**
 * Contrôles de périmètre pour les enseignants : un professeur n'accède qu'aux classes
 * (et donc aux élèves) avec lesquelles il a au moins un cours, en titulaire ou en remplaçant.
 * Les administrateurs ne sont pas restreints.
 */

type SessionUser = { id: string; role: string };

export function isAdminRole(role: string | undefined | null): boolean {
  return role === "ADMIN" || role === "SUPER_ADMIN";
}

/** Vérifie qu'un enseignant (ou admin) a accès à une classe. */
export async function canAccessClass(user: SessionUser, classId: string): Promise<boolean> {
  if (isAdminRole(user.role)) return true;
  if (user.role !== "TEACHER" || !classId) return false;

  const teacherId = await getEffectiveTeacherId(user.id);
  const lesson = await prisma.lesson.findFirst({
    where: {
      classId,
      OR: [{ teacherId }, { substituteId: teacherId }],
    },
    select: { id: true },
  });
  return Boolean(lesson);
}

/** Vérifie qu'un enseignant (ou admin) a accès à tous les élèves donnés (via leur classe). */
export async function canAccessStudents(user: SessionUser, studentIds: string[]): Promise<boolean> {
  if (isAdminRole(user.role)) return true;
  if (user.role !== "TEACHER") return false;

  const uniqueIds = Array.from(new Set(studentIds));
  if (uniqueIds.length === 0) return true;

  const students = await prisma.user.findMany({
    where: { id: { in: uniqueIds } },
    select: { classId: true },
  });
  if (students.length !== uniqueIds.length) return false;

  const classIds = Array.from(new Set(students.map((s) => s.classId)));
  if (classIds.some((c) => !c)) return false;

  for (const classId of classIds as string[]) {
    if (!(await canAccessClass(user, classId))) return false;
  }
  return true;
}

/**
 * Enseignant qui assure réellement le cours : le remplaçant s'il y en a un, sinon le titulaire.
 * Un titulaire remplacé perd tout accès au cours (appel, cahier de texte, devoirs) et ses heures
 * sont comptées au remplaçant.
 */
export function lessonInChargeTeacherId(lesson: {
  teacherId: string | null;
  substituteId: string | null;
}): string | null {
  return lesson.substituteId ?? lesson.teacherId;
}

/** Filtre Prisma : cours assurés par cet enseignant (titulaire non remplacé, ou remplaçant). */
export function lessonsInChargeWhere(teacherId: string) {
  return {
    OR: [{ teacherId, substituteId: null }, { substituteId: teacherId }],
  };
}

/** Vérifie qu'un enseignant (ou admin) assure un cours (titulaire non remplacé ou remplaçant). */
export async function canAccessLesson(
  user: SessionUser,
  lesson: { teacherId: string | null; substituteId: string | null }
): Promise<boolean> {
  if (isAdminRole(user.role)) return true;
  if (user.role !== "TEACHER") return false;

  const teacherId = await getEffectiveTeacherId(user.id);
  return lessonInChargeTeacherId(lesson) === teacherId;
}
