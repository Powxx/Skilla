"use server";

import prisma from "@/lib/prisma";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth-options";
import { revalidatePath } from "next/cache";

async function requireAdmin() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session.user.role !== "ADMIN" && session.user.role !== "SUPER_ADMIN")) {
    throw new Error("Action réservée aux administrateurs.");
  }
  return session;
}

function revalidateVisibility() {
  revalidatePath("/admin/report-cards");
  revalidatePath("/student/grades");
  revalidatePath("/parent/grades");
  revalidatePath("/employer/grades");
}

/** Publie ou masque les bulletins d'une classe pour une période donnée. */
export async function toggleClassReportCardsVisibility(classId: string, semesterId: string, visible: boolean) {
  await requireAdmin();
  await prisma.reportCardRelease.upsert({
    where: { classId_semesterId: { classId, semesterId } },
    update: { visible },
    create: { classId, semesterId, visible },
  });
  revalidateVisibility();
  return { ok: true };
}

/** Publie ou masque les bulletins de toutes les classes pour une période donnée. */
export async function setAllClassesReportCardsVisibility(semesterId: string, visible: boolean) {
  await requireAdmin();
  const classes = await prisma.class.findMany({ select: { id: true } });
  await prisma.$transaction(
    classes.map((c) =>
      prisma.reportCardRelease.upsert({
        where: { classId_semesterId: { classId: c.id, semesterId } },
        update: { visible },
        create: { classId: c.id, semesterId, visible },
      })
    )
  );
  revalidateVisibility();
  return { ok: true };
}
