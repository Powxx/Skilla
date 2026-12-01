"use server";

import prisma from "@/lib/prisma";
import { after } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth-options";
import { AttendanceStatus } from "@prisma/client";
import { createNotification, checkEventEnabled } from "@/lib/notifications";
import { getDispensedStudentIds, DISPENSED_ERROR } from "@/lib/dispensations";

/**
 * Vérifie en une seule requête que l'élève n'est pas dispensé de la matière du cours.
 */
async function isDispensedForLesson(lessonId: string, studentId: string) {
  const row = await prisma.dispensation.findFirst({
    where: { studentId, subject: { lessons: { some: { id: lessonId } } } },
    select: { id: true },
  });
  return Boolean(row);
}

// NB : les actions de ce fichier n'appellent volontairement PAS revalidatePath.
// Dans une Server Action, n'importe quel revalidatePath force Next à recalculer la page
// courante (/admin/absences : 250 cours + élèves + émargements) avant de répondre, ce qui
// rendait la justification d'absence très lente, voire en échec (timeout). La page gère
// son état localement (mises à jour optimistes) et les autres pages concernées sont
// dynamiques : elles relisent la base à chaque navigation.

async function requireAdmin() {
  const session = await getServerSession(authOptions);
  if (!session?.user || (session.user.role !== "ADMIN" && session.user.role !== "SUPER_ADMIN")) {
    throw new Error("Accès réservé aux administrateurs.");
  }
  return session;
}

export type LessonWithAttendancePayload = {
  id: string;
  subjectName: string;
  className: string;
  classId: string;
  teacherName: string;
  roomName: string;
  startTime: string;
  endTime: string;
  isAttendanceValidated: boolean;
  isAttendanceFinalized: boolean;
  attendanceFinalizedAt?: string | null;
  presentCount: number;
  absentCount: number;
  lateCount: number;
  excusedCount: number;
  totalClassStudents: number;
  students: Array<{
    studentId: string;
    firstName: string;
    lastName: string;
    formattedName?: string;
    attendanceId: string | null;
    status: "PRESENT" | "ABSENT" | "LATE" | "EXCUSED" | "UNSET";
    lateDuration?: number | null;
    reason?: string | null;
    isConfirmed?: boolean;
  }>;
};

import { formatStudentName, formatTeacherName } from "@/lib/user-utils";


/**
 * Récupère les cours sous forme de cartes d'appels avec les indicateurs et les élèves.
 */
export async function getAdminLessonsWithAttendance(filters?: {
  classId?: string;
  search?: string;
  date?: string;
}): Promise<LessonWithAttendancePayload[]> {
  await requireAdmin();

  let whereClause: any = {
    isCancelled: false
  };

  if (filters?.classId) {
    whereClause.classId = filters.classId;
  }

  if (filters?.date) {
    const targetDate = new Date(filters.date);
    const startOfDay = new Date(targetDate);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(targetDate);
    endOfDay.setHours(23, 59, 59, 999);
    whereClause.startTime = { gte: startOfDay, lte: endOfDay };
  } else {
    // Par défaut, afficher les cours passés et récents (jusqu'à demain fin de journée) pour faire remonter les cours du jour et récents
    const endOfTomorrow = new Date();
    endOfTomorrow.setDate(endOfTomorrow.getDate() + 1);
    endOfTomorrow.setHours(23, 59, 59, 999);
    whereClause.startTime = { lte: endOfTomorrow };
  }

  const lessons = await prisma.lesson.findMany({
    where: whereClause,
    include: {
      subject: { select: { name: true } },
      class: {
        include: {
          students: {
            where: { isActive: true },
            select: {
              id: true,
              firstName: true,
              lastName: true,
              dispensations: { select: { subjectId: true } }
            },
            orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }]
          }
        }
      },
      teacher: { select: { firstName: true, lastName: true } },
      substitute: { select: { firstName: true, lastName: true } },
      room: { select: { name: true } },
      attendances: {
        include: {
          student: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              dispensations: { select: { subjectId: true } }
            }
          }
        }
      }
    },
    orderBy: { startTime: 'desc' },
    take: 250
  });

  return lessons.map((lesson) => {
    const teacherUser = lesson.substitute || lesson.teacher;
    const teacherName = teacherUser ? formatTeacherName(teacherUser.firstName, teacherUser.lastName, "Sans prof") : "Sans prof";
    const subjectName = lesson.isFreeLesson ? (lesson.customSubject || "Cours libre") : (lesson.subject?.name || "Sans matière");
    const className = lesson.class?.name || "Sans classe";
    const roomName = lesson.room?.name || "Non assignée";
    // Les élèves dispensés de la matière du cours sont totalement exclus de l'appel
    const isDispensed = (dispensations?: { subjectId: string }[]) =>
      Boolean(lesson.subjectId && dispensations?.some((d) => d.subjectId === lesson.subjectId));
    const classStudents = (lesson.class?.students || []).filter((s) => !isDispensed(s.dispensations));
    const lessonAttendances = lesson.attendances.filter((att) => !isDispensed(att.student?.dispensations));

    const isAttendanceValidated = lesson.isAttendanceValidated || lessonAttendances.length > 0;
    const isAttendanceFinalized = lesson.isAttendanceFinalized ?? false;
    const attendanceFinalizedAt = lesson.attendanceFinalizedAt ? lesson.attendanceFinalizedAt.toISOString() : null;

    // Map d'émargement existant
    const attendanceMap = new Map<string, { id: string; status: AttendanceStatus; lateDuration?: number | null; reason?: string | null; isConfirmed: boolean }>();
    lessonAttendances.forEach((att) => {
      attendanceMap.set(att.studentId, { id: att.id, status: att.status, lateDuration: att.lateDuration, reason: att.reason, isConfirmed: att.isConfirmed ?? false });
    });

    // Combiner les élèves de la classe + tout élève supplémentaire qui aurait une présence enregistrée sur cette leçon
    const allStudentsMap = new Map<string, { firstName: string; lastName: string }>();
    classStudents.forEach((s) => allStudentsMap.set(s.id, { firstName: s.firstName || "", lastName: s.lastName || "" }));
    lessonAttendances.forEach((att) => {
      if (att.student && !allStudentsMap.has(att.student.id)) {
        allStudentsMap.set(att.student.id, { firstName: att.student.firstName || "", lastName: att.student.lastName || "" });
      }
    });

    let presentCount = 0;
    let absentCount = 0;
    let lateCount = 0;
    let excusedCount = 0;

    const studentList: Array<{
      studentId: string;
      firstName: string;
      lastName: string;
      formattedName: string;
      attendanceId: string | null;
      status: "PRESENT" | "ABSENT" | "LATE" | "EXCUSED" | "UNSET";
      lateDuration?: number | null;
      reason?: string | null;
      isConfirmed?: boolean;
    }> = [];

    allStudentsMap.forEach((info, studentId) => {
      const existing = attendanceMap.get(studentId);
      const formattedName = formatStudentName(info.firstName, info.lastName);

      let status: "PRESENT" | "ABSENT" | "LATE" | "EXCUSED" | "UNSET" = "UNSET";
      if (existing) {
        status = existing.status;
      } else if (isAttendanceValidated) {
        status = "PRESENT";
      } else {
        status = "UNSET";
      }
      
      if (status === "PRESENT") presentCount++;
      else if (status === "ABSENT") absentCount++;
      else if (status === "LATE") lateCount++;
      else if (status === "EXCUSED") excusedCount++;

      studentList.push({
        studentId,
        firstName: info.firstName,
        lastName: info.lastName,
        formattedName,
        attendanceId: existing?.id || null,
        status: status as any,
        lateDuration: existing?.lateDuration,
        reason: existing?.reason || null,
        isConfirmed: existing?.isConfirmed ?? false
      });
    });

    // Filtre de recherche par texte si fourni
    let filteredStudents = studentList;
    if (filters?.search?.trim()) {
      const q = filters.search.trim().toLowerCase();
      filteredStudents = studentList.filter(s => 
        `${s.firstName} ${s.lastName}`.toLowerCase().includes(q) ||
        s.formattedName.toLowerCase().includes(q) ||
        subjectName.toLowerCase().includes(q) ||
        className.toLowerCase().includes(q)
      );
    }

    return {
      id: lesson.id,
      subjectName,
      className,
      classId: lesson.classId,
      teacherName,
      roomName,
      startTime: lesson.startTime.toISOString(),
      endTime: lesson.endTime.toISOString(),
      isAttendanceValidated,
      isAttendanceFinalized,
      attendanceFinalizedAt,
      presentCount,
      absentCount,
      lateCount,
      excusedCount,
      totalClassStudents: allStudentsMap.size,
      students: filteredStudents
    };
  });
}

/**
 * Finalise ou rouvre un appel de cours côté administration.
 * Une fois finalisé, le cours est archivé et disparaît de la vue principale à traiter.
 */
export async function finalizeLessonAttendance(
  lessonId: string,
  isFinalized: boolean = true
) {
  await requireAdmin();

  await prisma.lesson.update({
    where: { id: lessonId },
    data: {
      isAttendanceFinalized: isFinalized,
      attendanceFinalizedAt: isFinalized ? new Date() : null,
      ...(isFinalized ? { isAttendanceValidated: true } : {})
    }
  });

  return { ok: true as const };
}

/**
 * Finalise plusieurs appels sélectionnés d'un coup côté administration.
 */
export async function finalizeMultipleLessonsAttendance(
  lessonIds: string[],
  isFinalized: boolean = true
) {
  await requireAdmin();

  if (!lessonIds || lessonIds.length === 0) {
    return { ok: true as const, count: 0 };
  }

  const result = await prisma.lesson.updateMany({
    where: { id: { in: lessonIds } },
    data: {
      isAttendanceFinalized: isFinalized,
      attendanceFinalizedAt: isFinalized ? new Date() : null,
      ...(isFinalized ? { isAttendanceValidated: true } : {})
    }
  });

  return { ok: true as const, count: result.count };
}

export type AdminAttendanceResult = { ok: true } | { ok: false; error: string };

/**
 * Met à jour ou crée le statut d'émargement d'un élève pour un cours.
 */
export async function updateStudentAttendance(
  lessonId: string,
  studentId: string,
  status: "PRESENT" | "ABSENT" | "LATE" | "EXCUSED",
  lateDuration?: number,
  reason?: string | null,
  isConfirmed?: boolean
): Promise<AdminAttendanceResult> {
  await requireAdmin();

  if (await isDispensedForLesson(lessonId, studentId)) {
    return { ok: false, error: DISPENSED_ERROR };
  }

  const computedLate = status === "LATE" ? (lateDuration || 15) : null;
  const updateData: {
    status: AttendanceStatus;
    lateDuration: number | null;
    reason?: string | null;
    isConfirmed?: boolean;
  } = {
    status: status as AttendanceStatus,
    lateDuration: computedLate,
  };
  if (reason !== undefined) updateData.reason = reason;
  if (isConfirmed !== undefined) updateData.isConfirmed = isConfirmed;

  try {
    await prisma.$transaction([
      prisma.attendance.upsert({
        where: { lessonId_studentId: { lessonId, studentId } },
        update: updateData,
        create: {
          lessonId,
          studentId,
          status: status as AttendanceStatus,
          lateDuration: computedLate,
          reason: reason || null,
          isConfirmed: isConfirmed ?? false
        }
      }),
      // Marque la leçon comme validée
      prisma.lesson.update({
        where: { id: lessonId },
        data: { isAttendanceValidated: true }
      }),
    ]);
  } catch (error) {
    console.error("Erreur mise à jour émargement (admin):", error);
    return { ok: false, error: "Impossible d'enregistrer la présence. Réessayez." };
  }

  // Alerte absence : envoyée sans bloquer la réponse
  if (status === "ABSENT") {
    after(() => sendAdminAbsenceAlert(studentId).catch((e) => console.error(e)));
  }

  return { ok: true };
}

async function sendAdminAbsenceAlert(studentId: string) {
  const isAbsenceEnabled = await checkEventEnabled("ABSENCE_ALERT");
  if (!isAbsenceEnabled) return;
  const student = await prisma.user.findUnique({
    where: { id: studentId },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      role: true,
      responsibles: { select: { id: true } },
      studentContracts: { select: { tutorId: true } }
    }
  });
  if (!student) return;
  const targets = [student.id, ...student.responsibles.map(r => r.id), ...student.studentContracts.map(c => c.tutorId)];
  await Promise.all(targets.map((targetId) =>
    createNotification({
      userId: targetId,
      title: "Alerte Absence (Admin)",
      message: `Une absence a été enregistrée pour ${formatStudentName(student.firstName, student.lastName)}.`,
      type: "WARNING",
      link: student.role === "STUDENT" ? "/student/absences" : undefined
    }).catch(e => console.error(e))
  ));
}

/**
 * Confirme ou disconfirme une absence côté administration pour le suivi.
 */
export async function toggleConfirmAttendance(
  lessonId: string,
  studentId: string,
  isConfirmed: boolean
): Promise<AdminAttendanceResult> {
  await requireAdmin();

  const { count } = await prisma.attendance.updateMany({
    where: { lessonId, studentId },
    data: { isConfirmed }
  });

  if (count === 0) {
    return { ok: false, error: "Émargement introuvable" };
  }
  return { ok: true };
}

/**
 * Justifie une absence avec un motif prédéfini et des explications.
 */
export async function updateAttendanceJustification(
  lessonId: string,
  studentId: string,
  reason: string,
  status: "EXCUSED" | "ABSENT" = "EXCUSED",
  isConfirmed: boolean = true
): Promise<AdminAttendanceResult> {
  await requireAdmin();

  if (await isDispensedForLesson(lessonId, studentId)) {
    return { ok: false, error: DISPENSED_ERROR };
  }

  try {
    await prisma.$transaction([
      prisma.attendance.upsert({
        where: { lessonId_studentId: { lessonId, studentId } },
        update: { status: status as AttendanceStatus, reason, isConfirmed, lateDuration: null },
        create: { lessonId, studentId, status: status as AttendanceStatus, reason, isConfirmed }
      }),
      prisma.lesson.update({
        where: { id: lessonId },
        data: { isAttendanceValidated: true }
      }),
    ]);
  } catch (error) {
    console.error("Erreur justification absence:", error);
    return { ok: false, error: "Impossible d'enregistrer la justification. Réessayez." };
  }

  return { ok: true };
}

export async function markAllStudentsPresent(lessonId: string): Promise<AdminAttendanceResult> {
  await requireAdmin();

  const lesson = await prisma.lesson.findUnique({
    where: { id: lessonId },
    select: {
      subjectId: true,
      class: { select: { students: { where: { isActive: true }, select: { id: true } } } }
    }
  });

  if (!lesson || !lesson.class) {
    return { ok: false, error: "Cours introuvable" };
  }

  const dispensedIds = await getDispensedStudentIds(
    lesson.subjectId,
    lesson.class.students.map((s) => s.id)
  );
  const studentIds = lesson.class.students.map((s) => s.id).filter((id) => !dispensedIds.has(id));

  await prisma.$transaction([
    prisma.attendance.updateMany({
      where: { lessonId, studentId: { in: studentIds } },
      data: { status: "PRESENT", lateDuration: null }
    }),
    prisma.attendance.createMany({
      data: studentIds.map((studentId) => ({ studentId, lessonId, status: "PRESENT" as AttendanceStatus })),
      skipDuplicates: true
    }),
    prisma.lesson.update({
      where: { id: lessonId },
      data: { isAttendanceValidated: true }
    }),
  ]);

  return { ok: true };
}

/**
 * Permet à un administrateur de rajouter un élève spécifique à une carte de cours.
 */
export async function addStudentToCourseCard(
  lessonId: string,
  studentId: string,
  status: "PRESENT" | "ABSENT" | "LATE" | "EXCUSED" = "PRESENT"
): Promise<AdminAttendanceResult> {
  await requireAdmin();

  if (await isDispensedForLesson(lessonId, studentId)) {
    return { ok: false, error: DISPENSED_ERROR };
  }

  await prisma.$transaction([
    prisma.attendance.upsert({
      where: { lessonId_studentId: { lessonId, studentId } },
      update: { status: status as AttendanceStatus },
      create: { studentId, lessonId, status: status as AttendanceStatus }
    }),
    prisma.lesson.update({
      where: { id: lessonId },
      data: { isAttendanceValidated: true }
    }),
  ]);

  return { ok: true };
}

/**
 * Crée un nouveau cours / séance d'appel manuellement par l'administrateur.
 */
export async function createAdminLessonRollCall(data: {
  classId: string;
  subjectId: string;
  teacherId: string;
  roomId?: string;
  startTime: string;
  endTime: string;
}) {
  await requireAdmin();

  const lesson = await prisma.lesson.create({
    data: {
      classId: data.classId,
      subjectId: data.subjectId,
      teacherId: data.teacherId,
      roomId: data.roomId || null,
      startTime: new Date(data.startTime),
      endTime: new Date(data.endTime),
      isAttendanceValidated: false
    }
  });

  return { ok: true, lessonId: lesson.id };
}

/**
 * Recherche des élèves éligibles pour les ajouter à une carte de cours.
 */
export async function searchStudentsForCourseCard(query: string = "") {
  await requireAdmin();

  const students = await prisma.user.findMany({
    where: {
      role: "STUDENT",
      isActive: true,
      OR: [
        { firstName: { contains: query, mode: "insensitive" } },
        { lastName: { contains: query, mode: "insensitive" } },
        { email: { contains: query, mode: "insensitive" } }
      ]
    },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      class: { select: { name: true } }
    },
    take: 20
  });

  return students.map(s => ({
    id: s.id,
    firstName: s.firstName || "",
    lastName: s.lastName || "",
    formattedName: formatStudentName(s.firstName, s.lastName),
    class: s.class
  }));
}
