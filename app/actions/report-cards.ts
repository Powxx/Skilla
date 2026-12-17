"use server";

import { runAfterResponse } from "@/lib/after-response";
import prisma from "@/lib/prisma";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth-options";
import { revalidatePath } from "next/cache";
import { createNotification, checkEventEnabled } from "@/lib/notifications";
import { isAdminRole } from "@/lib/teacher-access";
import { getEffectiveTeacherId } from "@/lib/teacher-utils";
import { getTeacherSubjectIdsForClass } from "@/lib/report-cards";

type SubjectComment = { subjectId: string; comment: string };

async function upsertSubjectAppraisals(
  studentId: string,
  semesterId: string,
  items: SubjectComment[],
  authorId: string
) {
  for (const item of items) {
    const comment = item.comment.trim();
    const where = { studentId_semesterId_subjectId: { studentId, semesterId, subjectId: item.subjectId } };
    if (!comment) {
      await prisma.subjectAppraisal.deleteMany({ where: { studentId, semesterId, subjectId: item.subjectId } });
      continue;
    }
    await prisma.subjectAppraisal.upsert({
      where,
      update: { comment, authorId },
      create: { studentId, semesterId, subjectId: item.subjectId, comment, authorId },
    });
  }
}

function revalidateBulletins(classId: string | null) {
  revalidatePath("/admin/report-cards");
  revalidatePath("/prof/bulletins");
  if (classId) {
    revalidatePath(`/admin/report-cards/${classId}`);
    revalidatePath(`/prof/bulletins/${classId}`);
  }
}

/**
 * Enregistre les appréciations par matière d'un élève.
 * Un professeur ne peut modifier que les matières qu'il assure dans la classe de l'élève ;
 * l'administration peut tout modifier.
 */
export async function saveSubjectAppraisals(data: {
  studentId: string;
  semesterId: string;
  items: SubjectComment[];
}) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) throw new Error("Non autorisé.");
  const role = String(session.user.role);
  if (!isAdminRole(role) && role !== "TEACHER") throw new Error("Non autorisé.");

  const student = await prisma.user.findUnique({
    where: { id: data.studentId },
    select: { classId: true, role: true },
  });
  if (!student?.classId || student.role !== "STUDENT") throw new Error("Élève introuvable.");

  if (!isAdminRole(role)) {
    const teacherId = await getEffectiveTeacherId(session.user.id);
    const allowed = new Set(await getTeacherSubjectIdsForClass(teacherId, student.classId));
    const forbidden = data.items.filter((i) => !allowed.has(i.subjectId));
    if (forbidden.length > 0) {
      throw new Error("Vous ne pouvez saisir d'appréciation que pour les matières que vous enseignez dans cette classe.");
    }
  }

  await upsertSubjectAppraisals(data.studentId, data.semesterId, data.items, session.user.id);
  revalidateBulletins(student.classId);
  return { ok: true };
}

/** Valide le bulletin (appréciation générale, mention, appréciations par matière). Réservé à l'administration. */
export async function saveReportCard(data: {
  studentId: string;
  semesterId: string;
  generalAppraisal: string;
  distinction?: string;
  subjectComments?: SubjectComment[];
}) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || !isAdminRole(String(session.user.role))) {
    throw new Error("Action réservée aux administrateurs.");
  }

  const student = await prisma.user.findUnique({
    where: { id: data.studentId },
    select: { id: true, role: true, classId: true, firstName: true, lastName: true, responsibles: { select: { id: true } } },
  });
  if (!student || student.role !== "STUDENT") throw new Error("Élève introuvable.");

  if (data.subjectComments?.length) {
    await upsertSubjectAppraisals(data.studentId, data.semesterId, data.subjectComments, session.user.id);
  }

  const existing = await prisma.reportCard.findUnique({
    where: { studentId_semesterId: { studentId: data.studentId, semesterId: data.semesterId } },
    select: { id: true },
  });

  const reportCard = await prisma.reportCard.upsert({
    where: { studentId_semesterId: { studentId: data.studentId, semesterId: data.semesterId } },
    update: { generalAppraisal: data.generalAppraisal, distinction: data.distinction || null },
    create: {
      studentId: data.studentId,
      semesterId: data.semesterId,
      generalAppraisal: data.generalAppraisal,
      distinction: data.distinction || null,
    },
  });

  // Notification uniquement à la première validation, pour éviter les doublons à chaque correction.
  if (!existing && (await checkEventEnabled("REPORT_CARD_AVAILABLE"))) {
    const studentName = `${(student.lastName || "").toUpperCase()} ${student.firstName || ""}`.trim();
    const targets = [
      { id: student.id, link: "/student/grades" },
      ...student.responsibles.map((r) => ({ id: r.id, link: "/parent/grades" })),
    ];
    for (const t of targets) {
      runAfterResponse(() => createNotification({
        userId: t.id,
        title: "Bulletin disponible",
        message: `Le bulletin du semestre est désormais disponible pour ${studentName}.`,
        type: "SUCCESS",
        link: t.link,
      }));
    }
  }

  revalidateBulletins(student.classId);
  return { ok: true, id: reportCard.id };
}
