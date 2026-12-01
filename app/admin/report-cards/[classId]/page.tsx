import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth-options";
import { redirect } from "next/navigation";
import BulletinPage from "@/components/report-cards/bulletin-page";

export const dynamic = "force-dynamic";

export default async function AdminClassReportCardPage({
  params,
  searchParams,
}: {
  params: Promise<{ classId: string }>;
  searchParams: Promise<{ semester?: string; student?: string }>;
}) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (String(session.user.role) !== "ADMIN" && String(session.user.role) !== "SUPER_ADMIN")) {
    redirect("/login");
  }
  const [{ classId }, { semester, student }] = await Promise.all([params, searchParams]);

  return (
    <div className="mx-auto max-w-6xl">
      <BulletinPage mode="admin" basePath="/admin/report-cards" classId={classId} semester={semester} student={student} />
    </div>
  );
}
