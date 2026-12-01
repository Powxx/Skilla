"use server";

import { getServerSession } from "next-auth/next";
import { canAccessClass, canAccessLesson } from "@/lib/teacher-access";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { authOptions } from "@/lib/auth-options";
import prisma from "@/lib/prisma";
import { AttendanceStatus } from "@prisma/client";
import { createNotification, checkEventEnabled } from "@/lib/notifications";

import { getEffectiveTeacherId } from "@/lib/teacher-utils";

// Types pour le payload
export type SubmitRollPayload = {
  classId: string;
  lessonId: string;
  markings: Record<string, "present" | "absent" | "late" | "excused">;
  lateDurations?: Record<string, number>; // Durée en minutes pour les retards
};

export type SubmitRollResult =
  | { ok: true; created: number; locked: number }
  | { ok: false; error: string };

const FINALIZED_ERROR =
  "Cet appel a été clôturé par la vie scolaire : il ne peut plus être modifié. Contactez l'administration pour toute correction.";

export async function updateAttendanceStatus(
  attendanceId: string,
  status: "ABSENT" | "EXCUSED"
): Promise<{ ok: true } | { ok: false; error: string }> {
  const session = await getServerSession(authOptions);

  if (!session?.user || (session.user.role !== "TEACHER" && session.user.role !== "ADMIN" && session.user.role !== "SUPER_ADMIN")) {
    return { ok: false, error: "Accès réservé aux enseignants et administrateurs." };
  }

  const attendance = await prisma.attendance.findUnique({
    where: { id: attendanceId },
    select: { lesson: { select: { teacherId: true, substituteId: true, isAttendanceFinalized: true } } },
  });
  if (!attendance || !(await canAccessLesson(session.user, attendance.lesson))) {
    return { ok: false, error: "Cet émargement ne concerne pas l'un de vos cours." };
  }
  if (attendance.lesson.isAttendanceFinalized) {
    return { ok: false, error: FINALIZED_ERROR };
  }

  try {
    await prisma.attendance.update({
      where: { id: attendanceId },
      data: { status: status as AttendanceStatus },
    });

    revalidatePath("/prof/appel");
    return { ok: true };
  } catch (error) {
    console.error("Erreur mise à jour absence:", error);
    return { ok: false, error: "Erreur de mise à jour." };
  }
}

export type RollCallStudent = {
  id: string;
  user: {
    id: string;
    firstName: string | null;
    lastName: string | null;
  };
};

export type RollCallDispensedStudent = {
  id: string;
  firstName: string;
  lastName: string;
  reason: string | null;
};

/** Émargement déjà enregistré pour un élève sur ce cours. */
export type RollCallExistingMark = {
  status: "present" | "absent" | "late" | "excused";
  lateDuration: number | null;
  reason: string | null;
  /** Traité par la vie scolaire (confirmé ou justifié) : l'enseignant ne peut plus le modifier. */
  locked: boolean;
};

const STATUS_TO_MARK: Record<AttendanceStatus, RollCallExistingMark["status"]> = {
  PRESENT: "present",
  ABSENT: "absent",
  LATE: "late",
  EXCUSED: "excused",
};

const MARK_TO_STATUS: Record<RollCallExistingMark["status"], AttendanceStatus> = {
  present: "PRESENT",
  absent: "ABSENT",
  late: "LATE",
  excused: "EXCUSED",
};

/**
 * Un émargement est "traité par la vie scolaire" lorsqu'il a été confirmé, ou justifié
 * avec un motif. L'appel de l'enseignant ne doit alors plus l'écraser.
 */
function isAdminProcessed(att: { isConfirmed: boolean; status: AttendanceStatus; reason: string | null }) {
  return att.isConfirmed || (att.status === "EXCUSED" && Boolean(att.reason));
}

/**
 * Récupère les élèves d'une classe pour l'appel d'un cours spécifique.
 * Les élèves dispensés de la matière sont isolés et exclus de l'appel.
 * Si un lessonId est fourni, renvoie aussi l'appel déjà enregistré pour ce cours,
 * pour que l'enseignant reparte de ce qui a été saisi (et non de « tous présents »).
 */
export async function getStudentsForRollCall(
  classId: string,
  subjectId?: string | null,
  lessonId?: string | null
): Promise<{
  students: RollCallStudent[];
  dispensedStudents: RollCallDispensedStudent[];
  existing: Record<string, RollCallExistingMark>;
  isFinalized: boolean;
}> {
  const empty = { students: [], dispensedStudents: [], existing: {}, isFinalized: false };
  const session = await getServerSession(authOptions);
  if (!session?.user || (session.user.role !== "TEACHER" && session.user.role !== "ADMIN" && session.user.role !== "SUPER_ADMIN")) {
    return empty;
  }

  if (!classId || !(await canAccessClass(session.user, classId))) {
    return empty;
  }

  const [classData, lesson] = await Promise.all([
    prisma.class.findUnique({
      where: { id: classId },
      include: {
        students: {
          where: { isActive: true },
          select: {
            id: true,
            firstName: true,
            lastName: true,
            dispensations: subjectId
              ? {
                  where: { subjectId },
                  select: { id: true, reason: true },
                }
              : false,
          },
          orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
        },
      },
    }),
    lessonId
      ? prisma.lesson.findUnique({
          where: { id: lessonId },
          select: {
            classId: true,
            isAttendanceFinalized: true,
            attendances: {
              select: { studentId: true, status: true, lateDuration: true, reason: true, isConfirmed: true },
            },
          },
        })
      : Promise.resolve(null),
  ]);

  if (!classData) return empty;

  const students: RollCallStudent[] = [];
  const dispensedStudents: RollCallDispensedStudent[] = [];

  for (const s of classData.students) {
    const isDispensed = Array.isArray(s.dispensations) && s.dispensations.length > 0;
    if (isDispensed) {
      dispensedStudents.push({
        id: s.id,
        firstName: s.firstName || "",
        lastName: s.lastName || "",
        reason: s.dispensations[0]?.reason || null,
      });
    } else {
      students.push({
        id: s.id,
        user: {
          id: s.id,
          firstName: s.firstName,
          lastName: s.lastName,
        },
      });
    }
  }

  const sameClass = Boolean(lesson && lesson.classId === classId);
  const existing: Record<string, RollCallExistingMark> = {};
  if (lesson && sameClass) {
    for (const att of lesson.attendances) {
      existing[att.studentId] = {
        status: STATUS_TO_MARK[att.status],
        lateDuration: att.lateDuration,
        reason: att.reason,
        locked: isAdminProcessed(att),
      };
    }
  }

  return {
    students,
    dispensedStudents,
    existing,
    isFinalized: Boolean(sameClass && lesson?.isAttendanceFinalized),
  };
}

/**
 * Enregistre (ou rectifie) l'appel d'un cours.
 *
 * L'appel n'est jamais effacé puis recréé : chaque élève est mis à jour individuellement, ce qui
 * préserve le travail de la vie scolaire (motifs, confirmations, justifications) et les élèves
 * ajoutés manuellement par l'administration. Un appel clôturé par l'administration est verrouillé.
 */
export async function submitRollCall(payload: SubmitRollPayload): Promise<SubmitRollResult> {
  const session = await getServerSession(authOptions);

  // 1. Vérification de sécurité
  if (!session?.user || (session.user.role !== "TEACHER" && session.user.role !== "ADMIN" && session.user.role !== "SUPER_ADMIN")) {
    return { ok: false, error: "Accès réservé aux enseignants et administrateurs." };
  }

  const { classId, lessonId, markings, lateDurations = {} } = payload;

  if (!classId || !lessonId) {
    return { ok: false, error: "Classe et Leçon requises." };
  }

  // 1b. Vérification des droits sur la leçon (en cas de remplacement, seul le remplaçant peut faire l'appel)
  const targetLesson = await prisma.lesson.findUnique({
    where: { id: lessonId },
    select: {
      teacherId: true,
      substituteId: true,
      subjectId: true,
      classId: true,
      isAttendanceFinalized: true,
      attendances: {
        select: { id: true, studentId: true, status: true, lateDuration: true, reason: true, isConfirmed: true },
      },
    },
  });

  if (!targetLesson) {
    return { ok: false, error: "Cours introuvable." };
  }

  // La classe transmise doit être celle du cours (empêche de faire l'appel d'une autre classe)
  if (targetLesson.classId !== classId) {
    return { ok: false, error: "La classe ne correspond pas au cours." };
  }

  const effectiveTeacherId = await getEffectiveTeacherId(session.user.id);
  const isAdmin = session.user.role === "ADMIN" || session.user.role === "SUPER_ADMIN";

  const isAuthorizedToRollCall = isAdmin || (
    targetLesson.substituteId
      ? targetLesson.substituteId === effectiveTeacherId
      : targetLesson.teacherId === effectiveTeacherId
  );

  if (!isAuthorizedToRollCall) {
    return { ok: false, error: "Ce cours ne vous est pas assigné ou fait l'objet d'un remplacement." };
  }

  if (targetLesson.isAttendanceFinalized) {
    return { ok: false, error: FINALIZED_ERROR };
  }

  // 2. Élèves actifs de la classe, hors dispensés
  const classe = await prisma.class.findUnique({
    where: { id: classId },
    select: {
      students: { where: { isActive: true }, select: { id: true } },
    },
  });

  if (!classe) {
    return { ok: false, error: "Classe introuvable." };
  }

  const dispensedRecords = targetLesson.subjectId
    ? await prisma.dispensation.findMany({
        where: {
          subjectId: targetLesson.subjectId,
          studentId: { in: classe.students.map((s) => s.id) },
        },
        select: { studentId: true },
      })
    : [];
  const dispensedSet = new Set(dispensedRecords.map((d) => d.studentId));
  const studentsToMark = classe.students.filter((s) => !dispensedSet.has(s.id));

  // 3. Calcul des changements, élève par élève
  const existingByStudent = new Map(targetLesson.attendances.map((a) => [a.studentId, a]));

  type Change = {
    studentId: string;
    status: AttendanceStatus;
    lateDuration: number | null;
    wasStatus: AttendanceStatus | null;
  };
  const toCreate: Change[] = [];
  const toUpdate: (Change & { id: string; clearReason: boolean })[] = [];
  let lockedCount = 0;
  let flaggedCount = 0;

  for (const student of studentsToMark) {
    const mark = markings[student.id] || "present";
    const status = MARK_TO_STATUS[mark] ?? "PRESENT";
    const lateDuration = status === "LATE" ? (lateDurations[student.id] || 0) : null;
    const existing = existingByStudent.get(student.id);

    // Déjà traité par la vie scolaire : on ne touche à rien
    if (existing && isAdminProcessed(existing)) {
      lockedCount++;
      continue;
    }

    if (status === "ABSENT" || status === "LATE") flaggedCount++;

    if (!existing) {
      toCreate.push({ studentId: student.id, status, lateDuration, wasStatus: null });
      continue;
    }

    if (existing.status === status && (existing.lateDuration ?? null) === lateDuration) continue;

    toUpdate.push({
      id: existing.id,
      studentId: student.id,
      status,
      lateDuration,
      wasStatus: existing.status,
      // Un élève repassé "présent" n'a plus de motif d'absence
      clearReason: status === "PRESENT",
    });
  }

  try {
    // 4. Écriture transactionnelle, sans aucune suppression
    await prisma.$transaction([
      ...(toCreate.length > 0
        ? [
            prisma.attendance.createMany({
              data: toCreate.map((c) => ({
                lessonId,
                studentId: c.studentId,
                status: c.status,
                lateDuration: c.lateDuration,
              })),
              skipDuplicates: true,
            }),
          ]
        : []),
      ...toUpdate.map((u) =>
        prisma.attendance.update({
          where: { id: u.id },
          data: {
            status: u.status,
            lateDuration: u.lateDuration,
            ...(u.clearReason ? { reason: null } : {}),
          },
        })
      ),
      prisma.lesson.update({
        where: { id: lessonId },
        data: { isAttendanceValidated: true },
      }),
    ]);
  } catch (error) {
    console.error("Erreur lors de l'enregistrement de l'appel:", error);
    return { ok: false, error: "Erreur lors de l'enregistrement en base de données. Réessayez." };
  }

  // 5. Notifications : uniquement pour les nouvelles absences / nouveaux retards
  // (rectifier un appel ne renvoie pas une alerte déjà envoyée). Envoi sans bloquer la réponse.
  const newlyFlagged = [...toCreate, ...toUpdate].filter((c) => c.wasStatus !== c.status);
  after(() => sendRollCallAlerts(newlyFlagged).catch((e) => console.error("Erreur notifications appel:", e)));

  // 6. Revalidation des pages qui affichent l'appel
  revalidatePath("/prof/appel");
  revalidatePath("/student/absences");

  return { ok: true, created: flaggedCount, locked: lockedCount };
}

async function sendRollCallAlerts(
  items: { studentId: string; status: AttendanceStatus; lateDuration: number | null }[]
) {
  if (items.length === 0) return;

  const [isAbsenceEnabled, isLateEnabled] = await Promise.all([
    checkEventEnabled("ABSENCE_ALERT"),
    checkEventEnabled("LATE_ALERT"),
  ]);

  const flaggedItems = items.filter(
    (item) =>
      (item.status === "ABSENT" && isAbsenceEnabled) ||
      (item.status === "LATE" && isLateEnabled)
  );
  if (flaggedItems.length === 0) return;

  const flaggedIds = [...new Set(flaggedItems.map((i) => i.studentId))];
  const studentsData = await prisma.user.findMany({
    where: { id: { in: flaggedIds } },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      role: true,
      responsibles: { select: { id: true } },
      studentContracts: { select: { tutorId: true } },
    },
  });

  const studentMap = new Map(studentsData.map((s) => [s.id, s]));
  const jobs: Promise<unknown>[] = [];

  for (const item of flaggedItems) {
    const student = studentMap.get(item.studentId);
    if (!student) continue;

    const studentName = `${(student.lastName || "").toUpperCase()} ${student.firstName || ""}`.trim();

    if (item.status === "ABSENT") {
      const targets = [
        student.id,
        ...student.responsibles.map((r) => r.id),
        ...student.studentContracts.map((c) => c.tutorId),
      ];
      for (const targetId of targets) {
        jobs.push(
          createNotification({
            userId: targetId,
            title: "Alerte Absence",
            message: `Une absence a été signalée pour ${studentName} aujourd'hui.`,
            type: "WARNING",
            link: student.role === "STUDENT" ? "/student/absences" : undefined,
          }).catch((e) => console.error(e))
        );
      }
    } else if (item.status === "LATE") {
      const targets = [student.id, ...student.responsibles.map((r) => r.id)];
      for (const targetId of targets) {
        jobs.push(
          createNotification({
            userId: targetId,
            title: "Alerte Retard",
            message: `Un retard de ${item.lateDuration || 0} minutes a été signalé pour ${studentName}.`,
            type: "WARNING",
            link: student.role === "STUDENT" ? "/student/absences" : undefined,
          }).catch((e) => console.error(e))
        );
      }
    }
  }

  await Promise.all(jobs);
}
