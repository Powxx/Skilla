import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth-options";
import { redirect } from "next/navigation";
import BulletinPage from "@/components/report-cards/bulletin-page";
import { canAccessClass } from "@/lib/teacher-access";
import { getEffectiveTeacherId } from "@/lib/teacher-utils";

export const dynamic = "force-dynamic";

export default async function ProfClassBulletinPage({
  params,
  searchParams,
}: {
  params: Promise<{ classId: string }>;
  searchParams: Promise<{ semester?: string; student?: string }>;
}) {
  const session = await getServerSession(authOptions);
  const role = String(session?.user?.role);
  if (!session?.user?.id || (role !== "TEACHER" && role !== "ADMIN" && role !== "SUPER_ADMIN")) {
    redirect("/login");
  }
  const [{ classId }, { semester, student }] = await Promise.all([params, searchParams]);

  if (!(await canAccessClass({ id: session.user.id, role }, classId))) {
    redirect("/prof/bulletins");
  }
  const teacherId = await getEffectiveTeacherId(session.user.id);

  return (
    <div className="mx-auto max-w-6xl">
      <BulletinPage
        mode="teacher"
        basePath="/prof/bulletins"
        classId={classId}
        semester={semester}
        student={student}
        teacherId={teacherId}
      />
    </div>
  );
}
