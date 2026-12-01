"use server";

import prisma from "@/lib/prisma";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth-options";
import { revalidatePath } from "next/cache";
import { canAccessStudents } from "@/lib/teacher-access";
import { LIVRET_COMMENT_MAX_LENGTH, LIVRET_LEVELS } from "@/lib/livret";

async function requireLivretEvaluator(studentId: string, category: string = "SCHOOL") {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    throw new Error("Non autorisé. Veuillez vous connecter.");
  }

  const role = session.user.role;
  if (role === "ADMIN" || role === "SUPER_ADMIN") {
    return session;
  }

  if (role === "TEACHER") {
    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { canAccessLivrets: true }
    });
    if (user?.canAccessLivrets === false) {
      throw new Error("Accès aux livrets restreint par l'administration.");
    }
    if (!(await canAccessStudents(session.user, [studentId]))) {
      throw new Error("Vous n'enseignez pas dans la classe de cet étudiant.");
    }
    return session;
  }

  if (role === "COMPANY_TUTOR" && category === "ENTERPRISE") {
    const hasContract = await prisma.companyContract.findFirst({
      where: { tutorId: session.user.id, studentId }
    });
    if (hasContract) {
      return session;
    }
  }

  throw new Error("Vous n'avez pas l'autorisation d'évaluer cet étudiant.");
}

export async function updateSkillLevel(studentId: string, competencyName: string, level: number, category: string = "SCHOOL", semesterId: string) {
  await requireLivretEvaluator(studentId, category);

  // Validation du niveau (0 = non applicable / non effectué, 1 à 3 = acquisition)
  const safeLevel = Math.round(level);
  if (!(safeLevel in LIVRET_LEVELS)) {
    throw new Error("Niveau d'évaluation invalide.");
  }
  if (!semesterId) {
    throw new Error("Période manquante.");
  }

  const existing = await prisma.evaluation.findFirst({
    where: { studentId, competency: competencyName, category, semesterId },
    select: { id: true }
  });

  if (existing) {
    await prisma.evaluation.update({
      where: { id: existing.id },
      data: { level: safeLevel, source: category === "SCHOOL" ? "TEACHER_EVAL" : "EMPLOYER_EVAL" }
    });
  } else {
    await prisma.evaluation.create({
      data: {
        studentId,
        competency: competencyName,
        level: safeLevel,
        semesterId,
        source: category === "SCHOOL" ? "TEACHER_EVAL" : "EMPLOYER_EVAL",
        category
      }
    });
  }

  revalidateLivretPaths();
  revalidatePath("/admin/recap/competencies");
}

function revalidateLivretPaths() {
  revalidatePath("/prof/livret");
  revalidatePath("/student/livret");
  revalidatePath("/parent/livret");
  revalidatePath("/employer/livret");
  revalidatePath("/admin/livret");
}

/**
 * Commentaire général du livret pour une période, côté école (professeurs / administration)
 * ou côté entreprise (tuteur / administration). Un texte vide supprime le commentaire.
 */
export async function saveLivretComment(studentId: string, semesterId: string, category: string, comment: string) {
  if (category !== "SCHOOL" && category !== "ENTERPRISE") {
    throw new Error("Partie du livret invalide.");
  }
  if (!semesterId) {
    throw new Error("Période manquante.");
  }
  const session = await requireLivretEvaluator(studentId, category);
  const role = session.user.role;
  if (category === "ENTERPRISE" && role === "TEACHER") {
    throw new Error("Le commentaire entreprise est réservé au tuteur et à l'administration.");
  }
  if (category === "SCHOOL" && role === "COMPANY_TUTOR") {
    throw new Error("Le commentaire école est réservé aux formateurs et à l'administration.");
  }

  const text = (comment ?? "").trim();
  if (text.length > LIVRET_COMMENT_MAX_LENGTH) {
    throw new Error(`Le commentaire ne doit pas dépasser ${LIVRET_COMMENT_MAX_LENGTH} caractères.`);
  }

  const key = { studentId_semesterId_category: { studentId, semesterId, category } };
  if (!text) {
    await prisma.livretComment.deleteMany({ where: { studentId, semesterId, category } });
  } else {
    await prisma.livretComment.upsert({
      where: key,
      create: { studentId, semesterId, category, comment: text, authorId: session.user.id },
      update: { comment: text, authorId: session.user.id },
    });
  }

  revalidateLivretPaths();
}

export async function addCompetency(studentId: string, competencyName: string) {
  await requireLivretEvaluator(studentId, "SCHOOL");

  if (!competencyName?.trim()) {
    throw new Error("Le libellé de la compétence est obligatoire.");
  }

  await prisma.evaluation.create({
    data: {
      studentId,
      competency: competencyName.trim(),
      level: 1,
      source: "TEACHER_EVAL"
    }
  });
  revalidatePath("/prof/livret");
}
