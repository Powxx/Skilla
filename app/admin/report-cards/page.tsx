import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth-options";
import { redirect } from "next/navigation";
import prisma from "@/lib/prisma";
import ClassCards from "@/components/report-cards/class-cards";
import { getClassBulletinSummaries } from "@/lib/report-cards";
import { setAllClassesReportCardsVisibility, toggleClassReportCardsVisibility } from "./actions";

export const dynamic = "force-dynamic";

export default async function AdminReportCardsPage({
  searchParams,
}: {
  searchParams: Promise<{ semester?: string }>;
}) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (String(session.user.role) !== "ADMIN" && String(session.user.role) !== "SUPER_ADMIN")) {
    redirect("/login");
  }

  const { semester } = await searchParams;
  const semesters = await prisma.semester.findMany({
    orderBy: { startDate: "desc" },
    include: { schoolYear: { select: { name: true } } },
  });
  const semesterId = semesters.find((s) => s.id === semester)?.id ?? semesters[0]?.id;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <div className="mx-auto max-w-6xl">
        <header className="mb-8">
          <h1 className="text-3xl font-black tracking-tight text-slate-900">Gestion des Bulletins</h1>
          <p className="mt-2 font-medium text-slate-500">Sélectionnez une classe pour préparer et valider les bulletins de ses élèves.</p>
        </header>

        {!semesterId ? (
          <div className="rounded-3xl border border-dashed border-slate-200 bg-white p-12 text-center text-sm italic text-slate-400">
            Aucun semestre configuré.
          </div>
        ) : (
          <ClassCards
            key={semesterId}
            mode="admin"
            basePath="/admin/report-cards"
            semesterId={semesterId}
            semesters={semesters.map((s) => ({ id: s.id, name: s.name, schoolYear: s.schoolYear?.name ?? null }))}
            classes={await getClassBulletinSummaries(semesterId)}
            onToggleVisibility={toggleClassReportCardsVisibility}
            onToggleAll={setAllClassesReportCardsVisibility}
          />
        )}
      </div>
    </div>
  );
}
