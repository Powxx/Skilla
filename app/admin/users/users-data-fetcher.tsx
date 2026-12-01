import type { Prisma, Role } from "@prisma/client";
import prisma from "@/lib/prisma";
import UsersShell, { type ListedUserRow } from "./users-shell";

const PAGE_SIZE = 15;

function getParam(raw: string | string[] | undefined): string | undefined {
  if (raw == null) return undefined;
  return Array.isArray(raw) ? raw[0] : raw;
}

function parseRole(raw: string | undefined): Role | undefined {
  if (!raw?.trim()) return undefined;
  const cleaned = raw.trim().toUpperCase();
  const allowed = ["SUPER_ADMIN", "ADMIN", "TEACHER", "STUDENT", "RESPONSIBLE", "COMPANY_TUTOR"] as const;
  if (!allowed.includes(cleaned as (typeof allowed)[number])) return undefined;
  return cleaned as Role;
}

export default async function UsersDataFetcher({
  searchParamsPromise,
}: {
  searchParamsPromise: Promise<Record<string, string | string[] | undefined>> | Record<string, string | string[] | undefined>;
}) {
  const searchParams = await searchParamsPromise;
  
  const q = getParam(searchParams?.q)?.trim() ?? "";
  const roleRaw = getParam(searchParams?.role)?.trim() ?? "";
  const roleFilter = parseRole(roleRaw);
  const connRaw = getParam(searchParams?.conn)?.trim() ?? "";
  
  const cursorParam = getParam(searchParams?.cursor)?.trim();
  const dir = getParam(searchParams?.dir) === 'prev' ? 'prev' : 'next';
  
  const pageRaw = Number.parseInt(getParam(searchParams?.page) ?? "1", 10);
  const page = Number.isFinite(pageRaw) && pageRaw > 0 ? pageRaw : 1;

  // Les comptes supprimés (archivés) restent en base pour l'historique mais ne sont plus gérables ici.
  const clauses: Prisma.UserWhereInput[] = [{ deletedAt: null }];

  if (roleFilter) {
    clauses.push({ role: roleFilter });
  }

  if (connRaw === "never") {
    clauses.push({ lastLoginAt: null });
  } else if (connRaw === "inactive30") {
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    clauses.push({
      OR: [
        { lastLoginAt: null },
        { lastLoginAt: { lt: thirtyDaysAgo } },
      ],
    });
  } else if (connRaw === "recent7") {
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
    clauses.push({
      lastLoginAt: { gte: sevenDaysAgo },
    });
  }

  if (q.length > 0) {
    const digitsOnly = q.replace(/\D/g, "");
    const orClauses: Prisma.UserWhereInput[] = [
      { email: { contains: q, mode: "insensitive" } },
      { firstName: { contains: q, mode: "insensitive" } },
      { lastName: { contains: q, mode: "insensitive" } },
      { username: { contains: q, mode: "insensitive" } },
      { phone: { contains: q, mode: "insensitive" } },
    ];

    if (digitsOnly.length >= 3 && digitsOnly !== q) {
      orClauses.push({ phone: { contains: digitsOnly, mode: "insensitive" } });
    }

    clauses.push({
      OR: orClauses,
    });
  }

  const where: Prisma.UserWhereInput = { AND: clauses };

  const take = dir === 'prev' ? -PAGE_SIZE : PAGE_SIZE;
  const skip = cursorParam ? 1 : 0;

  const [total, rawUsers, classes] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }, { id: "asc" }],
      cursor: cursorParam ? { id: cursorParam } : undefined,
      skip,
      take,
      select: {
        id: true,
        email: true,
        username: true,
        firstName: true,
        lastName: true,
        role: true,
        phone: true,
        company: true,
        class: { select: { id: true, name: true } }, 
        studentProfile: { select: { id: true } },
        contract: { select: { id: true } },
        canAccessLivrets: true,
        canManageUsers: true,
        canManageSettings: true,
        canManagePlanning: true,
        canManageRH: true,
        canImpersonate: true,
        isGeneralAdmin: true,
        isActive: true,
        lastLoginAt: true,
        _count: { select: { lessons: true } },
      },
    }),
    prisma.class.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);
  
  const users: ListedUserRow[] = rawUsers.map((u) => {
    const hasStudentProfile = !!u.studentProfile;
    const hasTeacherProfile = !!u.contract;
  
    const teacherCourseCount = u._count?.lessons ?? 0;
  
    return {
      id: u.id,
      email: u.email || "", 
      username: u.username,
      firstName: u.firstName || "",
      lastName: u.lastName || "",
      role: u.role,
      phone: u.phone,
      company: u.company,
      lockedRole: hasStudentProfile || (hasTeacherProfile && teacherCourseCount > 0),
      hasStudentProfile,
      hasTeacherProfile,
      studentClass: u.class ?? null,
      teacherCourseCount,
      canAccessLivrets: u.canAccessLivrets,
      canManageUsers: u.canManageUsers,
      canManageSettings: u.canManageSettings,
      canManagePlanning: u.canManagePlanning,
      canManageRH: u.canManageRH,
      canImpersonate: u.canImpersonate,
      isGeneralAdmin: u.isGeneralAdmin ?? false,
      isActive: u.isActive,
      lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
    };
  });

  return (
    <UsersShell
      users={users}
      total={total}
      page={page}
      pageSize={PAGE_SIZE}
      classes={classes}
      initialQuery={q}
      initialRole={roleRaw}
      initialConn={connRaw}
    />
  );
}
