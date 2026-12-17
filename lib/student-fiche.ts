import prisma from "@/lib/prisma";
import { buildBulletin, type BulletinData } from "@/lib/report-cards";
import { LIVRET_LEVELS, livretLevel } from "@/lib/livret";
import { formatUserName } from "@/lib/user-utils";

/**
 * Fiche élève complète (administration) : rassemble toutes les données d'un élève
 * et les met en forme dans un document HTML autonome, imprimable en PDF.
 * Structure : en-tête → synthèse (indicateurs + alertes) → détails section par section.
 */

const TZ = "Europe/Paris";

const dateFmt = new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric" });
const dateTimeFmt = new Intl.DateTimeFormat("fr-FR", {
  timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
});
const timeFmt = new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });

function d(date: Date | null | undefined): string {
  return date ? dateFmt.format(date) : "—";
}
function dt(date: Date | null | undefined): string {
  return date ? dateTimeFmt.format(date) : "—";
}
function esc(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
/** Texte multi-ligne échappé (sauts de ligne conservés). */
function escText(value: string | null | undefined): string {
  return value && value.trim() ? esc(value).replace(/\n/g, "<br>") : "—";
}
function num(value: number | null | undefined, digits = 2): string {
  return value === null || value === undefined || Number.isNaN(value) ? "—" : value.toFixed(digits).replace(".", ",");
}
function pct(value: number | null): string {
  return value === null ? "—" : `${Math.round(value * 100)} %`;
}
function hours(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return m ? `${h} h ${String(m).padStart(2, "0")}` : `${h} h`;
}
function name(u: { firstName: string | null; lastName: string | null } | null | undefined, fallback = "—"): string {
  return u ? formatUserName(u.firstName, u.lastName, fallback) : fallback;
}

const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: "Super administrateur", ADMIN: "Administrateur", TEACHER: "Enseignant",
  STUDENT: "Élève", RESPONSIBLE: "Responsable légal", COMPANY_TUTOR: "Tuteur entreprise",
};
const ATTENDANCE_LABELS: Record<string, string> = {
  PRESENT: "Présent", ABSENT: "Absent (non justifié)", LATE: "Retard", EXCUSED: "Absent (justifié)",
};
const SANCTION_STATUS_LABELS: Record<string, string> = {
  PLANIFIE: "Planifiée", REALISE: "Réalisée", NON_PRESENT: "Non présenté", EXCUSE: "Excusée / annulée",
};
const CONTRACT_LABELS: Record<string, string> = { APPRENTICESHIP: "Contrat d'apprentissage", INTERNSHIP: "Convention de stage" };
const RHYTHM_LABELS: Record<string, string> = {
  WEEKLY: "Hebdomadaire", ALTERNANCE_1_3: "Alternance 1 sem. école / 3 sem. entreprise", ALTERNANCE_1_4: "Alternance 1 sem. école / 4 sem. entreprise",
};
const MEETING_LABELS: Record<string, string> = { PENDING: "En attente", SCHEDULED: "Planifié", REJECTED: "Refusé", COMPLETED: "Effectué" };
const CATEGORY_LABELS: Record<string, string> = { SCHOOL: "École", ENTERPRISE: "Entreprise" };

function lessonLabel(l: { isFreeLesson: boolean; customSubject: string | null; subject: { name: string } | null }): string {
  return l.isFreeLesson ? l.customSubject || "Cours libre" : l.subject?.name || "Sans matière";
}
function lessonTeacher(l: {
  isFreeLesson: boolean; customTeacher: string | null;
  teacher: { firstName: string | null; lastName: string | null } | null;
  substitute: { firstName: string | null; lastName: string | null } | null;
}): string {
  if (l.isFreeLesson && l.customTeacher) return l.customTeacher;
  if (l.substitute) return `${name(l.substitute)} (remplaçant)`;
  return name(l.teacher);
}
function minutesBetween(a: Date, b: Date): number {
  return Math.max(0, (b.getTime() - a.getTime()) / 60000);
}

const lessonSelect = {
  id: true, startTime: true, endTime: true, isCancelled: true, isFreeLesson: true, customSubject: true, customTeacher: true,
  subject: { select: { id: true, name: true } },
  teacher: { select: { firstName: true, lastName: true } },
  substitute: { select: { firstName: true, lastName: true } },
} as const;

/** Charge toutes les données de l'élève. Retourne `null` si l'utilisateur n'existe pas. */
export async function loadStudentFiche(studentId: string) {
  const student = await prisma.user.findUnique({
    where: { id: studentId },
    select: {
      id: true, email: true, username: true, role: true, firstName: true, lastName: true, phone: true, address: true,
      birthday: true, createdAt: true, lastLoginAt: true, loginStreak: true, isActive: true, deletedAt: true,
      deletionRequested: true, conductPoints: true, classId: true,
      class: { select: { id: true, name: true, rhythm: true, cycleWeeks: true } },
      responsibles: {
        where: { deletedAt: null },
        select: { firstName: true, lastName: true, email: true, phone: true, address: true, lastLoginAt: true },
        orderBy: { lastName: "asc" },
      },
      studentContracts: {
        select: {
          companyName: true, type: true, startDate: true, endDate: true,
          tutor: { select: { firstName: true, lastName: true, email: true, phone: true, company: true } },
        },
        orderBy: { startDate: "desc" },
      },
      dispensations: { select: { reason: true, createdAt: true, subject: { select: { name: true } } } },
    },
  });
  if (!student) return null;

  const now = new Date();

  const [
    grades, attendances, sanctions, sanctionEvents, evaluations, livretComments, reportCards, subjectAppraisals,
    homeworkLessons, completions, semesters, releases, meetings, complaints, surveys, gameScores, schoolNameSetting,
  ] = await Promise.all([
    prisma.grade.findMany({
      where: { studentId },
      select: {
        id: true, value: true, coefficient: true, comment: true, createdAt: true, subjectId: true, semesterId: true,
        subject: { select: { name: true } }, teacher: { select: { firstName: true, lastName: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.attendance.findMany({
      where: { studentId, lesson: { isCancelled: false } },
      select: {
        status: true, lateDuration: true, reason: true, isConfirmed: true,
        lesson: { select: lessonSelect },
      },
      orderBy: { lesson: { startTime: "asc" } },
    }),
    prisma.sanction.findMany({
      where: { studentId },
      select: {
        id: true, reason: true, date: true, createdAt: true, duration: true, status: true, pointsCost: true,
        sanctionType: { select: { name: true } },
        givenBy: { select: { firstName: true, lastName: true } },
        comments: {
          select: { body: true, createdAt: true, author: { select: { firstName: true, lastName: true } } },
          orderBy: { createdAt: "asc" },
        },
      },
      orderBy: { date: "desc" },
    }),
    prisma.sanctionActionEvent.findMany({
      where: { studentId },
      select: { type: true, description: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    }),
    prisma.evaluation.findMany({
      where: { studentId },
      select: { competency: true, level: true, source: true, category: true, semesterId: true, updatedAt: true },
      orderBy: [{ category: "asc" }, { competency: "asc" }],
    }),
    prisma.livretComment.findMany({
      where: { studentId },
      select: { comment: true, category: true, semesterId: true, updatedAt: true, author: { select: { firstName: true, lastName: true } } },
    }),
    prisma.reportCard.findMany({ where: { studentId }, select: { semesterId: true } }),
    prisma.subjectAppraisal.findMany({ where: { studentId }, select: { semesterId: true } }),
    student.classId
      ? prisma.lesson.findMany({
          where: { classId: student.classId, isCancelled: false, homework: { not: null }, startTime: { lte: now } },
          select: { ...lessonSelect, homework: true },
          orderBy: { startTime: "desc" },
        })
      : Promise.resolve([]),
    prisma.homeworkCompletion.findMany({ where: { studentId }, select: { lessonId: true, completedAt: true } }),
    prisma.semester.findMany({
      select: { id: true, name: true, startDate: true, endDate: true, schoolYear: { select: { name: true } } },
      orderBy: { startDate: "asc" },
    }),
    student.classId
      ? prisma.reportCardRelease.findMany({ where: { classId: student.classId }, select: { semesterId: true, visible: true } })
      : Promise.resolve([]),
    prisma.meetingRequest.findMany({
      where: { senderId: studentId },
      select: { reason: true, status: true, requestedAt: true, scheduledAt: true, adminNotes: true },
      orderBy: { requestedAt: "desc" },
    }),
    prisma.complaint.findMany({
      where: { senderId: studentId },
      select: { subject: true, description: true, status: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    }),
    prisma.satisfactionSurvey.findMany({
      where: { userId: studentId },
      select: { rating: true, comment: true, createdAt: true, campaign: { select: { title: true } } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.gameScore.findMany({ where: { userId: studentId }, select: { gameKey: true, score: true, createdAt: true } }),
    prisma.globalSetting.findUnique({ where: { key: "SCHOOL_NAME" }, select: { value: true } }),
  ]);

  // Périodes concernées : toutes celles où l'élève a des données.
  const semesterIdsWithData = new Set<string>([
    ...grades.map((g) => g.semesterId),
    ...reportCards.map((r) => r.semesterId),
    ...subjectAppraisals.map((a) => a.semesterId),
    ...livretComments.map((c) => c.semesterId),
    ...evaluations.map((e) => e.semesterId).filter((id): id is string => Boolean(id)),
  ]);
  const currentSemester = semesters.find((s) => s.startDate <= now && s.endDate >= now);
  if (currentSemester && student.classId) semesterIdsWithData.add(currentSemester.id);
  const relevantSemesters = semesters.filter((s) => semesterIdsWithData.has(s.id));

  const bulletins = new Map<string, BulletinData>();
  if (student.classId) {
    const classId = student.classId;
    const built = await Promise.all(relevantSemesters.map((s) => buildBulletin(studentId, classId, s.id)));
    relevantSemesters.forEach((s, i) => bulletins.set(s.id, built[i]));
  }

  return {
    student, grades, attendances, sanctions, sanctionEvents, evaluations, livretComments, homeworkLessons, completions,
    semesters: relevantSemesters, currentSemesterId: currentSemester?.id ?? null, bulletins,
    releases, meetings, complaints, surveys, gameScores,
    schoolName: schoolNameSetting?.value || "Skilla",
    generatedAt: now,
  };
}

export type StudentFicheData = NonNullable<Awaited<ReturnType<typeof loadStudentFiche>>>;

function weightedAverage(items: { value: number; coefficient: number }[]): number | null {
  let sum = 0;
  let coef = 0;
  for (const g of items) {
    const c = g.coefficient || 1;
    sum += g.value * c;
    coef += c;
  }
  return coef > 0 ? sum / coef : null;
}

function mean(values: (number | null)[]): number | null {
  const v = values.filter((a): a is number => a !== null);
  return v.length ? v.reduce((a, x) => a + x, 0) / v.length : null;
}

/**
 * Moyenne générale, même règle que le bulletin : moyenne simple des moyennes de matières
 * (chaque moyenne de matière étant pondérée par les coefficients des notes).
 */
function bulletinGeneralAverage(b: BulletinData): number | null {
  return mean(b.subjects.map((s) => s.average));
}

/** Même règle que `bulletinGeneralAverage`, calculée directement à partir des notes (élève sans classe). */
function generalAverageFromGrades(grades: { subjectId: string; value: number; coefficient: number }[]): number | null {
  const bySubject = new Map<string, { value: number; coefficient: number }[]>();
  for (const g of grades) bySubject.set(g.subjectId, [...(bySubject.get(g.subjectId) ?? []), g]);
  return mean([...bySubject.values()].map(weightedAverage));
}

function gradeClass(value: number | null): string {
  if (value === null) return "";
  if (value < 8) return "bad";
  if (value < 10) return "warn";
  if (value >= 14) return "good";
  return "";
}

/** Génère le document HTML complet de la fiche. `autoPrint` ouvre la boîte d'impression (export PDF). */
export function renderStudentFicheHtml(data: StudentFicheData, opts: { autoPrint?: boolean; generatedBy?: string } = {}): string {
  const { student } = data;
  const fullName = formatUserName(student.firstName, student.lastName, "Élève");
  const completedIds = new Set(data.completions.map((c) => c.lessonId));
  const semesterById = new Map(data.semesters.map((s) => [s.id, s]));
  const semesterLabel = (id: string | null) => {
    if (!id) return "Sans période";
    const s = semesterById.get(id);
    return s ? `${s.name}${s.schoolYear ? ` (${s.schoolYear.name})` : ""}` : "Période inconnue";
  };

  // ---------- Indicateurs ----------
  // Moyenne de chaque période (règle du bulletin), puis moyenne des périodes : même chiffre que les blocs de détail.
  const periodAverage = (semesterId: string) => {
    const b = data.bulletins.get(semesterId);
    return b ? bulletinGeneralAverage(b) : generalAverageFromGrades(data.grades.filter((g) => g.semesterId === semesterId));
  };
  const overallAverage = mean(data.semesters.map((s) => periodAverage(s.id)));
  const currentAverage = data.currentSemesterId ? periodAverage(data.currentSemesterId) : null;

  const records = data.attendances;
  const nonExcusedAbs = records.filter((a) => a.status === "ABSENT");
  const excusedAbs = records.filter((a) => a.status === "EXCUSED");
  const lates = records.filter((a) => a.status === "LATE");
  const missedMinutes = [...nonExcusedAbs, ...excusedAbs].reduce((acc, a) => acc + minutesBetween(a.lesson.startTime, a.lesson.endTime), 0);
  const nonExcusedMinutes = nonExcusedAbs.reduce((acc, a) => acc + minutesBetween(a.lesson.startTime, a.lesson.endTime), 0);
  const lateMinutes = lates.reduce((acc, a) => acc + (a.lateDuration ?? 0), 0);
  const plannedMinutes = records.reduce((acc, a) => acc + minutesBetween(a.lesson.startTime, a.lesson.endTime), 0);
  const attendanceRate = plannedMinutes > 0 ? 1 - missedMinutes / plannedMinutes : null;

  const activeSanctions = data.sanctions.filter((s) => s.status !== "EXCUSE");
  const pointsLost = activeSanctions.reduce((acc, s) => acc + s.pointsCost, 0);

  const homeworkDone = data.homeworkLessons.filter((l) => completedIds.has(l.id)).length;
  const homeworkRate = data.homeworkLessons.length ? homeworkDone / data.homeworkLessons.length : null;

  const evaluated = data.evaluations.filter((e) => livretLevel(e.level) !== 0);
  const acquired = evaluated.filter((e) => livretLevel(e.level) === 3).length;
  const inProgress = evaluated.filter((e) => livretLevel(e.level) === 2).length;
  const livretRate = evaluated.length ? acquired / evaluated.length : null;

  // Moyennes par matière (toutes périodes) pour la synthèse.
  const bySubject = new Map<string, { name: string; grades: { value: number; coefficient: number }[] }>();
  for (const g of data.grades) {
    const entry = bySubject.get(g.subjectId) ?? { name: g.subject.name, grades: [] };
    entry.grades.push(g);
    bySubject.set(g.subjectId, entry);
  }
  const subjectAverages = [...bySubject.values()]
    .map((s) => ({ name: s.name, avg: weightedAverage(s.grades), count: s.grades.length }))
    .sort((a, b) => (b.avg ?? 0) - (a.avg ?? 0));
  const strengths = subjectAverages.filter((s) => s.avg !== null && s.avg >= 14).slice(0, 3);
  const weaknesses = [...subjectAverages].reverse().filter((s) => s.avg !== null && s.avg < 10).slice(0, 3);

  // ---------- Alertes ----------
  const alerts: { level: "bad" | "warn" | "info"; text: string }[] = [];
  if (!student.isActive) alerts.push({ level: "warn", text: "Compte suspendu." });
  if (student.deletedAt) alerts.push({ level: "bad", text: `Compte supprimé (archivé) le ${d(student.deletedAt)}.` });
  if (student.deletionRequested) alerts.push({ level: "warn", text: "Demande de suppression RGPD en cours." });
  if (!student.classId) alerts.push({ level: "warn", text: "Élève sans classe affectée." });
  if (overallAverage !== null && overallAverage < 10) alerts.push({ level: overallAverage < 8 ? "bad" : "warn", text: `Moyenne générale sous la moyenne (${num(overallAverage)}/20).` });
  if (nonExcusedAbs.length >= 3) alerts.push({ level: nonExcusedAbs.length >= 6 ? "bad" : "warn", text: `${nonExcusedAbs.length} absences non justifiées (${hours(nonExcusedMinutes)}).` });
  if (attendanceRate !== null && attendanceRate < 0.9) alerts.push({ level: attendanceRate < 0.8 ? "bad" : "warn", text: `Taux de présence de ${pct(attendanceRate)}.` });
  if (lates.length >= 5) alerts.push({ level: "warn", text: `${lates.length} retards cumulés (${hours(lateMinutes)}).` });
  const unconfirmed = records.filter((a) => a.status !== "PRESENT" && !a.isConfirmed).length;
  if (unconfirmed > 0) alerts.push({ level: "info", text: `${unconfirmed} absence(s)/retard(s) non encore confirmé(s) par l'administration.` });
  if (student.conductPoints < 50) alerts.push({ level: student.conductPoints < 20 ? "bad" : "warn", text: `Points de conduite faibles : ${student.conductPoints}/100.` });
  const plannedSanctions = data.sanctions.filter((s) => s.status === "PLANIFIE").length;
  if (plannedSanctions > 0) alerts.push({ level: "info", text: `${plannedSanctions} sanction(s) planifiée(s) à effectuer.` });
  if (homeworkRate !== null && homeworkRate < 0.5 && data.homeworkLessons.length >= 4) alerts.push({ level: "warn", text: `Seulement ${pct(homeworkRate)} des devoirs marqués comme faits.` });
  if (student.responsibles.length === 0) alerts.push({ level: "info", text: "Aucun responsable légal rattaché." });
  const activeContract = student.studentContracts.find((c) => c.startDate <= data.generatedAt && c.endDate >= data.generatedAt);
  if (student.class && student.class.rhythm !== "WEEKLY" && !activeContract) alerts.push({ level: "warn", text: "Classe en alternance mais aucun contrat entreprise en cours." });
  if (!student.lastLoginAt) alerts.push({ level: "info", text: "L'élève ne s'est jamais connecté à la plateforme." });

  // ---------- Construction HTML ----------
  const kpi = (label: string, value: string, sub = "", tone = "") =>
    `<div class="kpi ${tone}"><div class="kpi-label">${esc(label)}</div><div class="kpi-value">${value}</div>${sub ? `<div class="kpi-sub">${sub}</div>` : ""}</div>`;
  const row = (label: string, value: string) => `<tr><th>${esc(label)}</th><td>${value}</td></tr>`;
  const table = (headers: string[], rows: string[], empty = "Aucune donnée.") =>
    rows.length
      ? `<table class="data"><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table>`
      : `<p class="empty">${esc(empty)}</p>`;

  const sections: string[] = [];

  // 1. Identité & compte
  sections.push(`
  <section>
    <h2><span class="num">1</span> Identité &amp; compte</h2>
    <table class="kv">
      ${row("Nom complet", esc(fullName))}
      ${row("Rôle", esc(ROLE_LABELS[student.role] ?? student.role))}
      ${row("Date de naissance", d(student.birthday))}
      ${row("Adresse", escText(student.address))}
      ${row("E-mail", esc(student.email))}
      ${row("Téléphone", esc(student.phone))}
      ${row("Identifiant", esc(student.username))}
      ${row("Classe", esc(student.class?.name ?? "Sans classe"))}
      ${row("Rythme de la classe", esc(student.class ? RHYTHM_LABELS[student.class.rhythm] ?? student.class.rhythm : null))}
      ${row("Statut du compte", student.deletedAt ? `<span class="tag bad">Supprimé le ${d(student.deletedAt)}</span>` : student.isActive ? `<span class="tag good">Actif</span>` : `<span class="tag warn">Suspendu</span>`)}
      ${row("Demande RGPD", student.deletionRequested ? `<span class="tag warn">Suppression demandée</span>` : "Non")}
      ${row("Compte créé le", d(student.createdAt))}
      ${row("Dernière connexion", student.lastLoginAt ? dt(student.lastLoginAt) : "Jamais connecté")}
      ${row("Série de connexions", `${student.loginStreak} jour(s) consécutif(s)`)}
      ${row("Identifiant interne", `<code>${esc(student.id)}</code>`)}
    </table>
  </section>`);

  // 2. Responsables
  sections.push(`
  <section>
    <h2><span class="num">2</span> Responsables légaux</h2>
    ${table(
      ["Nom", "E-mail", "Téléphone", "Adresse", "Dernière connexion"],
      student.responsibles.map((r) => `<tr><td><strong>${esc(name(r))}</strong></td><td>${esc(r.email)}</td><td>${esc(r.phone)}</td><td>${escText(r.address)}</td><td>${r.lastLoginAt ? dt(r.lastLoginAt) : "Jamais"}</td></tr>`),
      "Aucun responsable légal rattaché.",
    )}
  </section>`);

  // 3. Entreprise
  sections.push(`
  <section>
    <h2><span class="num">3</span> Entreprise &amp; contrats</h2>
    ${table(
      ["Entreprise", "Type", "Début", "Fin", "Statut", "Tuteur", "Contact tuteur"],
      student.studentContracts.map((c) => {
        const status = c.endDate < data.generatedAt ? `<span class="tag">Terminé</span>` : c.startDate > data.generatedAt ? `<span class="tag info">À venir</span>` : `<span class="tag good">En cours</span>`;
        return `<tr><td><strong>${esc(c.companyName)}</strong></td><td>${esc(CONTRACT_LABELS[c.type] ?? c.type)}</td><td>${d(c.startDate)}</td><td>${d(c.endDate)}</td><td>${status}</td><td>${esc(name(c.tutor))}</td><td>${esc(c.tutor.email)}<br>${esc(c.tutor.phone)}</td></tr>`;
      }),
      "Aucun contrat d'alternance ou de stage enregistré.",
    )}
  </section>`);

  // 4. Résultats scolaires
  const releaseBySemester = new Map(data.releases.map((r) => [r.semesterId, r.visible]));
  const semesterBlocks = data.semesters.map((s) => {
    const b = data.bulletins.get(s.id);
    const semGrades = data.grades.filter((g) => g.semesterId === s.id);
    const general = periodAverage(s.id);
    const published = releaseBySemester.get(s.id) === true;
    const bulletinTable = b
      ? table(
          ["Matière", "Enseignant(s)", "Moy. élève", "Moy. classe", "Appréciation"],
          b.subjects.map((r) => `<tr><td><strong>${esc(r.subjectName)}</strong></td><td>${esc(r.teacherNames)}</td><td class="n ${gradeClass(r.average)}">${r.isDispensed ? `<span class="tag">Dispensé</span>` : num(r.average)}</td><td class="n">${num(r.classAverage)}</td><td>${escText(r.appraisal)}</td></tr>`),
          "Aucune matière pour cette période.",
        )
      : "";
    const gradesTable = table(
      ["Date", "Matière", "Note", "Coef.", "Enseignant", "Commentaire"],
      semGrades.map((g) => `<tr><td>${d(g.createdAt)}</td><td>${esc(g.subject.name)}</td><td class="n ${gradeClass(g.value)}">${num(g.value)}/20</td><td class="n">${num(g.coefficient, 1)}</td><td>${esc(name(g.teacher))}</td><td>${escText(g.comment)}</td></tr>`),
      "Aucune note sur cette période.",
    );
    return `
    <div class="sub">
      <h3>${esc(s.name)}${s.schoolYear ? ` — ${esc(s.schoolYear.name)}` : ""} <small>(${d(s.startDate)} → ${d(s.endDate)})</small></h3>
      <div class="inline-stats">
        <span>Moyenne générale : <strong class="${gradeClass(general)}">${num(general)}</strong></span>
        <span>Notes : <strong>${semGrades.length}</strong></span>
        <span>Bulletin : <strong>${published ? "publié" : "non publié"}</strong>${b?.isValidated ? " · validé" : ""}</span>
      </div>
      ${b ? `<h4>Bulletin</h4>${bulletinTable}
      <table class="kv compact">
        ${row("Appréciation générale", escText(b.generalAppraisal))}
        ${row("Distinction", esc(b.distinction))}
      </table>` : ""}
      <h4>Détail des notes</h4>
      ${gradesTable}
    </div>`;
  });
  sections.push(`
  <section class="page-break">
    <h2><span class="num">4</span> Résultats scolaires</h2>
    ${semesterBlocks.length ? semesterBlocks.join("") : `<p class="empty">Aucun résultat enregistré.</p>`}
  </section>`);

  // 5. Assiduité
  const attBySubject = new Map<string, { total: number; abs: number; exc: number; late: number; missed: number }>();
  for (const a of records) {
    const key = lessonLabel(a.lesson);
    const e = attBySubject.get(key) ?? { total: 0, abs: 0, exc: 0, late: 0, missed: 0 };
    e.total++;
    if (a.status === "ABSENT") e.abs++;
    if (a.status === "EXCUSED") e.exc++;
    if (a.status === "LATE") e.late++;
    if (a.status === "ABSENT" || a.status === "EXCUSED") e.missed += minutesBetween(a.lesson.startTime, a.lesson.endTime);
    attBySubject.set(key, e);
  }
  const incidents = records.filter((a) => a.status !== "PRESENT").reverse();
  sections.push(`
  <section class="page-break">
    <h2><span class="num">5</span> Assiduité</h2>
    <div class="inline-stats">
      <span>Cours émargés : <strong>${records.length}</strong> (${hours(plannedMinutes)})</span>
      <span>Taux de présence : <strong>${pct(attendanceRate)}</strong></span>
      <span>Absences non justifiées : <strong>${nonExcusedAbs.length}</strong> (${hours(nonExcusedMinutes)})</span>
      <span>Absences justifiées : <strong>${excusedAbs.length}</strong></span>
      <span>Retards : <strong>${lates.length}</strong> (${lateMinutes} min)</span>
    </div>
    <h4>Par matière</h4>
    ${table(
      ["Matière", "Cours émargés", "Abs. non just.", "Abs. just.", "Retards", "Heures manquées"],
      [...attBySubject.entries()].sort((a, b) => b[1].missed - a[1].missed).map(([k, e]) => `<tr><td>${esc(k)}</td><td class="n">${e.total}</td><td class="n ${e.abs ? "bad" : ""}">${e.abs}</td><td class="n">${e.exc}</td><td class="n">${e.late}</td><td class="n">${hours(e.missed)}</td></tr>`),
      "Aucun émargement enregistré.",
    )}
    <h4>Historique des absences et retards</h4>
    ${table(
      ["Date", "Horaire", "Cours", "Enseignant", "Statut", "Retard", "Motif", "Confirmé"],
      incidents.map((a) => {
        const tone = a.status === "ABSENT" ? "bad" : a.status === "LATE" ? "warn" : "info";
        return `<tr><td>${d(a.lesson.startTime)}</td><td>${timeFmt.format(a.lesson.startTime)}–${timeFmt.format(a.lesson.endTime)}</td><td>${esc(lessonLabel(a.lesson))}</td><td>${esc(lessonTeacher(a.lesson))}</td><td><span class="tag ${tone}">${esc(ATTENDANCE_LABELS[a.status])}</span></td><td class="n">${a.status === "LATE" && a.lateDuration ? `${a.lateDuration} min` : "—"}</td><td>${escText(a.reason)}</td><td>${a.isConfirmed ? "Oui" : "Non"}</td></tr>`;
      }),
      "Aucune absence ni retard.",
    )}
  </section>`);

  // 6. Livret de compétences
  const livretGroups = new Map<string, typeof data.evaluations>();
  for (const e of data.evaluations) {
    const key = `${e.semesterId ?? ""}|${e.category}`;
    if (!livretGroups.has(key)) livretGroups.set(key, []);
    livretGroups.get(key)!.push(e);
  }
  const livretSemesterIds = [...new Set([...data.evaluations.map((e) => e.semesterId), ...data.livretComments.map((c) => c.semesterId)])];
  const livretBlocks = livretSemesterIds.map((semId) => {
    const parts = ["SCHOOL", "ENTERPRISE"].map((cat) => {
      const evals = livretGroups.get(`${semId ?? ""}|${cat}`) ?? [];
      const comment = data.livretComments.find((c) => c.semesterId === semId && c.category === cat);
      if (!evals.length && !comment) return "";
      return `
        <h4>Partie ${esc(CATEGORY_LABELS[cat])}</h4>
        ${table(
          ["Compétence", "Niveau", "Source", "Mis à jour"],
          evals.map((e) => {
            const lvl = livretLevel(e.level);
            const tone = lvl === 3 ? "good" : lvl === 2 ? "warn" : lvl === 1 ? "bad" : "";
            return `<tr><td>${esc(e.competency)}</td><td><span class="tag ${tone}">${esc(LIVRET_LEVELS[lvl].label)}</span></td><td>${esc(e.source)}</td><td>${d(e.updatedAt)}</td></tr>`;
          }),
          "Aucune compétence évaluée.",
        )}
        ${comment ? `<div class="quote"><div class="quote-meta">Commentaire général — ${esc(name(comment.author, "Auteur inconnu"))}, ${d(comment.updatedAt)}</div>${escText(comment.comment)}</div>` : ""}`;
    });
    return `<div class="sub"><h3>${esc(semesterLabel(semId))}</h3>${parts.join("")}</div>`;
  });
  sections.push(`
  <section class="page-break">
    <h2><span class="num">6</span> Livret d'apprentissage (compétences)</h2>
    ${livretBlocks.length ? livretBlocks.join("") : `<p class="empty">Aucune évaluation de compétences.</p>`}
  </section>`);

  // 7. Vie scolaire / sanctions
  sections.push(`
  <section class="page-break">
    <h2><span class="num">7</span> Vie scolaire &amp; sanctions</h2>
    <div class="inline-stats">
      <span>Points de conduite : <strong class="${student.conductPoints < 50 ? "bad" : ""}">${student.conductPoints}/100</strong></span>
      <span>Sanctions : <strong>${data.sanctions.length}</strong> (dont ${plannedSanctions} planifiée(s))</span>
      <span>Points retirés : <strong>${pointsLost}</strong></span>
    </div>
    ${data.sanctions.length ? data.sanctions.map((s) => `
      <div class="card">
        <div class="card-head"><strong>${esc(s.sanctionType.name)}</strong> — ${d(s.date)} <span class="tag ${s.status === "PLANIFIE" ? "warn" : s.status === "NON_PRESENT" ? "bad" : s.status === "REALISE" ? "good" : ""}">${esc(SANCTION_STATUS_LABELS[s.status])}</span>${s.pointsCost ? ` <span class="tag bad">−${s.pointsCost} pts</span>` : ""}</div>
        <div class="card-meta">Donnée par ${esc(name(s.givenBy))} le ${d(s.createdAt)}${s.duration ? ` · Durée : ${esc(s.duration)}` : ""}</div>
        <div>${escText(s.reason)}</div>
        ${s.comments.length ? `<ul class="comments">${s.comments.map((c) => `<li><span class="quote-meta">${esc(name(c.author))}, ${dt(c.createdAt)} :</span> ${escText(c.body)}</li>`).join("")}</ul>` : ""}
      </div>`).join("") : `<p class="empty">Aucune sanction.</p>`}
    ${data.sanctionEvents.length ? `<h4>Événements disciplinaires automatiques</h4>${table(
      ["Date", "Type", "Description"],
      data.sanctionEvents.map((e) => `<tr><td>${dt(e.createdAt)}</td><td>${esc(e.type)}</td><td>${escText(e.description)}</td></tr>`),
    )}` : ""}
  </section>`);

  // 8. Devoirs
  sections.push(`
  <section class="page-break">
    <h2><span class="num">8</span> Travail personnel (devoirs)</h2>
    <div class="inline-stats">
      <span>Devoirs donnés : <strong>${data.homeworkLessons.length}</strong></span>
      <span>Marqués comme faits : <strong>${homeworkDone}</strong> (${pct(homeworkRate)})</span>
    </div>
    ${table(
      ["Date du cours", "Matière", "Enseignant", "Travail demandé", "Fait"],
      data.homeworkLessons.map((l) => `<tr><td>${d(l.startTime)}</td><td>${esc(lessonLabel(l))}</td><td>${esc(lessonTeacher(l))}</td><td>${escText(l.homework)}</td><td>${completedIds.has(l.id) ? `<span class="tag good">Oui</span>` : `<span class="tag">Non</span>`}</td></tr>`),
      "Aucun devoir donné à la classe.",
    )}
  </section>`);

  // 9. Dispenses
  sections.push(`
  <section>
    <h2><span class="num">9</span> Dispenses</h2>
    ${table(
      ["Matière", "Motif", "Depuis le"],
      student.dispensations.map((x) => `<tr><td>${esc(x.subject.name)}</td><td>${escText(x.reason)}</td><td>${d(x.createdAt)}</td></tr>`),
      "Aucune dispense.",
    )}
  </section>`);

  // 10. Démarches & activité
  sections.push(`
  <section>
    <h2><span class="num">10</span> Démarches &amp; activité sur la plateforme</h2>
    <h4>Demandes d'entretien</h4>
    ${table(
      ["Demandée le", "Motif", "Statut", "Planifié le", "Notes admin"],
      data.meetings.map((m) => `<tr><td>${d(m.requestedAt)}</td><td>${escText(m.reason)}</td><td>${esc(MEETING_LABELS[m.status] ?? m.status)}</td><td>${m.scheduledAt ? dt(m.scheduledAt) : "—"}</td><td>${escText(m.adminNotes)}</td></tr>`),
      "Aucune demande d'entretien.",
    )}
    <h4>Réclamations</h4>
    ${table(
      ["Date", "Objet", "Description", "Statut"],
      data.complaints.map((c) => `<tr><td>${d(c.createdAt)}</td><td>${esc(c.subject)}</td><td>${escText(c.description)}</td><td>${c.status === "OPEN" ? `<span class="tag warn">Ouverte</span>` : `<span class="tag">Close</span>`}</td></tr>`),
      "Aucune réclamation.",
    )}
    <h4>Enquêtes de satisfaction</h4>
    ${table(
      ["Date", "Campagne", "Note", "Commentaire"],
      data.surveys.map((s) => `<tr><td>${d(s.createdAt)}</td><td>${esc(s.campaign?.title ?? "Enquête libre")}</td><td class="n">${s.rating}/5</td><td>${escText(s.comment)}</td></tr>`),
      "Aucune réponse aux enquêtes.",
    )}
    ${data.gameScores.length ? `<h4>Mini-jeux pédagogiques</h4>${table(
      ["Jeu", "Meilleur score", "Date"],
      data.gameScores.map((g) => `<tr><td>${esc(g.gameKey)}</td><td class="n">${g.score}</td><td>${d(g.createdAt)}</td></tr>`),
    )}` : ""}
  </section>`);

  // ---------- Synthèse ----------
  const alertTone = { bad: "bad", warn: "warn", info: "info" } as const;
  const synthesis = `
  <section class="synthesis">
    <h2>Synthèse</h2>
    <div class="id-card">
      <div>
        <div class="id-name">${esc(fullName)}</div>
        <div class="id-meta">${esc(student.class?.name ?? "Sans classe")}${student.birthday ? ` · né(e) le ${d(student.birthday)}` : ""}</div>
        <div class="id-meta">${esc(student.email)}${student.phone ? ` · ${esc(student.phone)}` : ""}</div>
      </div>
      <div class="id-side">
        ${activeContract ? `<div><strong>Entreprise :</strong> ${esc(activeContract.companyName)}</div><div><strong>Tuteur :</strong> ${esc(name(activeContract.tutor))}</div>` : `<div class="muted">Aucun contrat en cours</div>`}
        <div><strong>Responsable(s) :</strong> ${student.responsibles.length ? student.responsibles.map((r) => esc(name(r))).join(", ") : "—"}</div>
      </div>
    </div>
    <div class="kpis">
      ${kpi("Moyenne générale", `${num(overallAverage)}<small>/20</small>`, `moyenne des ${data.semesters.length} période(s) · ${data.grades.length} note(s)`, gradeClass(overallAverage))}
      ${kpi("Période en cours", `${num(currentAverage)}<small>/20</small>`, esc(data.currentSemesterId ? semesterLabel(data.currentSemesterId) : "Aucune période en cours"), gradeClass(currentAverage))}
      ${kpi("Taux de présence", pct(attendanceRate), `${hours(missedMinutes)} manquées`, attendanceRate === null ? "" : attendanceRate < 0.8 ? "bad" : attendanceRate < 0.9 ? "warn" : "good")}
      ${kpi("Absences", `${nonExcusedAbs.length + excusedAbs.length}`, `${nonExcusedAbs.length} non justifiée(s) · ${excusedAbs.length} justifiée(s)`, nonExcusedAbs.length >= 6 ? "bad" : nonExcusedAbs.length >= 3 ? "warn" : "")}
      ${kpi("Retards", `${lates.length}`, `${lateMinutes} min cumulées`, lates.length >= 5 ? "warn" : "")}
      ${kpi("Conduite", `${student.conductPoints}<small>/100</small>`, `${data.sanctions.length} sanction(s)`, student.conductPoints < 20 ? "bad" : student.conductPoints < 50 ? "warn" : "good")}
      ${kpi("Compétences acquises", pct(livretRate), `${acquired} acquise(s) · ${inProgress} en cours / ${evaluated.length}`, livretRate === null ? "" : livretRate >= 0.6 ? "good" : livretRate < 0.3 ? "warn" : "")}
      ${kpi("Devoirs faits", pct(homeworkRate), `${homeworkDone}/${data.homeworkLessons.length}`, homeworkRate !== null && homeworkRate < 0.5 ? "warn" : "")}
    </div>
    <div class="two-col">
      <div>
        <h4>Points d'attention</h4>
        ${alerts.length ? `<ul class="alerts">${alerts.map((a) => `<li class="${alertTone[a.level]}">${esc(a.text)}</li>`).join("")}</ul>` : `<p class="good-note">Aucun point d'attention particulier.</p>`}
      </div>
      <div>
        <h4>Moyennes par matière</h4>
        ${subjectAverages.length ? `<table class="data compact"><tbody>${subjectAverages.map((s) => `<tr><td>${esc(s.name)}</td><td class="n ${gradeClass(s.avg)}">${num(s.avg)}</td><td class="n muted">${s.count} note(s)</td></tr>`).join("")}</tbody></table>` : `<p class="empty">Aucune note.</p>`}
        ${strengths.length ? `<p class="small"><strong>Points forts :</strong> ${strengths.map((s) => esc(s.name)).join(", ")}</p>` : ""}
        ${weaknesses.length ? `<p class="small"><strong>À renforcer :</strong> ${weaknesses.map((s) => esc(s.name)).join(", ")}</p>` : ""}
      </div>
    </div>
  </section>`;

  const title = `Fiche élève — ${fullName}`;
  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  :root { --ink:#0f172a; --muted:#64748b; --line:#e2e8f0; --soft:#f8fafc; --accent:#2563eb;
    --good:#047857; --good-bg:#ecfdf5; --warn:#b45309; --warn-bg:#fffbeb; --bad:#b91c1c; --bad-bg:#fef2f2; --info:#1d4ed8; --info-bg:#eff6ff; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: "Segoe UI", system-ui, -apple-system, Roboto, Helvetica, Arial, sans-serif; color: var(--ink); background: #f1f5f9; font-size: 12.5px; line-height: 1.45; }
  .page { max-width: 1000px; margin: 24px auto; background: #fff; padding: 36px 40px; border-radius: 14px; box-shadow: 0 10px 30px rgba(15,23,42,.08); }
  .toolbar { position: sticky; top: 0; z-index: 5; display: flex; justify-content: center; gap: 8px; padding: 10px; background: rgba(15,23,42,.92); }
  .toolbar button { border: 0; border-radius: 8px; padding: 8px 14px; font-weight: 700; font-size: 12px; cursor: pointer; background: #fff; color: var(--ink); }
  .toolbar button.primary { background: var(--accent); color: #fff; }
  header.doc { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 3px solid var(--ink); padding-bottom: 14px; margin-bottom: 22px; }
  header.doc .school { font-size: 11px; font-weight: 800; letter-spacing: .14em; text-transform: uppercase; color: var(--muted); }
  header.doc h1 { margin: 4px 0 0; font-size: 26px; letter-spacing: -.02em; }
  header.doc .meta { text-align: right; font-size: 11px; color: var(--muted); }
  h2 { font-size: 16px; margin: 30px 0 12px; padding-bottom: 6px; border-bottom: 1px solid var(--line); display: flex; align-items: center; gap: 8px; }
  h2 .num { display: inline-flex; width: 22px; height: 22px; border-radius: 6px; background: var(--ink); color: #fff; font-size: 11px; align-items: center; justify-content: center; }
  h3 { font-size: 14px; margin: 18px 0 8px; } h3 small { color: var(--muted); font-weight: 500; }
  h4 { font-size: 11px; text-transform: uppercase; letter-spacing: .08em; color: var(--muted); margin: 14px 0 6px; }
  .synthesis h2 { margin-top: 0; }
  .id-card { display: flex; justify-content: space-between; gap: 20px; background: var(--soft); border: 1px solid var(--line); border-radius: 12px; padding: 16px 18px; margin-bottom: 14px; }
  .id-name { font-size: 20px; font-weight: 800; } .id-meta { color: var(--muted); margin-top: 2px; } .id-side { text-align: right; font-size: 12px; }
  .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 16px; }
  .kpi { border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; border-top: 3px solid var(--line); }
  .kpi.good { border-top-color: var(--good); } .kpi.warn { border-top-color: #f59e0b; } .kpi.bad { border-top-color: var(--bad); }
  .kpi-label { font-size: 10px; text-transform: uppercase; letter-spacing: .08em; color: var(--muted); font-weight: 700; }
  .kpi-value { font-size: 22px; font-weight: 800; margin-top: 2px; } .kpi-value small { font-size: 12px; color: var(--muted); font-weight: 600; }
  .kpi-sub { font-size: 10.5px; color: var(--muted); }
  .two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }
  ul.alerts { list-style: none; margin: 0; padding: 0; } ul.alerts li { padding: 6px 10px; border-radius: 8px; margin-bottom: 5px; border-left: 3px solid; }
  ul.alerts li.bad { background: var(--bad-bg); border-color: var(--bad); color: var(--bad); }
  ul.alerts li.warn { background: var(--warn-bg); border-color: #f59e0b; color: var(--warn); }
  ul.alerts li.info { background: var(--info-bg); border-color: var(--info); color: var(--info); }
  .good-note { color: var(--good); background: var(--good-bg); padding: 8px 10px; border-radius: 8px; }
  table { width: 100%; border-collapse: collapse; }
  table.kv th { text-align: left; width: 210px; color: var(--muted); font-weight: 600; padding: 5px 8px; vertical-align: top; }
  table.kv td { padding: 5px 8px; } table.kv tr + tr { border-top: 1px solid var(--line); } table.kv.compact { margin-top: 8px; }
  table.data { font-size: 11.5px; margin-bottom: 6px; }
  table.data thead th { background: var(--soft); text-align: left; font-size: 10px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); padding: 6px 8px; border-bottom: 1px solid var(--line); }
  table.data td { padding: 5px 8px; border-bottom: 1px solid var(--line); vertical-align: top; }
  table.data.compact td { padding: 3px 6px; }
  td.n { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .good { color: var(--good); } .warn { color: var(--warn); } .bad { color: var(--bad); } .muted { color: var(--muted); }
  .tag { display: inline-block; padding: 1px 7px; border-radius: 999px; font-size: 10px; font-weight: 700; background: #f1f5f9; color: #475569; white-space: nowrap; }
  .tag.good { background: var(--good-bg); color: var(--good); } .tag.warn { background: var(--warn-bg); color: var(--warn); }
  .tag.bad { background: var(--bad-bg); color: var(--bad); } .tag.info { background: var(--info-bg); color: var(--info); }
  .inline-stats { display: flex; flex-wrap: wrap; gap: 6px 18px; background: var(--soft); border-radius: 8px; padding: 8px 12px; margin-bottom: 6px; }
  .sub { border-left: 3px solid var(--line); padding-left: 14px; margin-bottom: 18px; }
  .card { border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; margin-bottom: 8px; break-inside: avoid; }
  .card-head { margin-bottom: 2px; } .card-meta, .quote-meta { color: var(--muted); font-size: 11px; margin-bottom: 4px; }
  .quote { background: var(--soft); border-left: 3px solid var(--accent); padding: 8px 12px; border-radius: 6px; margin-top: 8px; }
  ul.comments { margin: 6px 0 0; padding-left: 18px; }
  .empty { color: var(--muted); font-style: italic; margin: 4px 0; } .small { font-size: 11.5px; margin: 6px 0 0; }
  code { font-size: 10.5px; color: var(--muted); }
  footer.doc { margin-top: 30px; padding-top: 10px; border-top: 1px solid var(--line); font-size: 10px; color: var(--muted); text-align: center; }
  @media (max-width: 760px) { .kpis { grid-template-columns: repeat(2, 1fr); } .two-col { grid-template-columns: 1fr; } .page { padding: 20px; } }
  @page { size: A4; margin: 12mm; }
  @media print {
    body { background: #fff; font-size: 11px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .toolbar { display: none; }
    .page { margin: 0; padding: 0; box-shadow: none; border-radius: 0; max-width: none; }
    .page-break { break-before: page; }
    tr, .kpi, .id-card { break-inside: avoid; }
    thead { display: table-header-group; }
    h2, h3, h4 { break-after: avoid; }
  }
</style>
</head>
<body>
<div class="toolbar">
  <button class="primary" onclick="window.print()">Imprimer / Enregistrer en PDF</button>
  <button onclick="window.close()">Fermer</button>
</div>
<div class="page">
  <header class="doc">
    <div>
      <div class="school">${esc(data.schoolName)}</div>
      <h1>Fiche élève</h1>
    </div>
    <div class="meta">
      Document confidentiel<br>
      Généré le ${dt(data.generatedAt)}${opts.generatedBy ? `<br>par ${esc(opts.generatedBy)}` : ""}
    </div>
  </header>
  ${synthesis}
  <h2 style="margin-top:34px;border-bottom:3px solid var(--ink)">Détails</h2>
  ${sections.join("\n")}
  <footer class="doc">${esc(data.schoolName)} · Fiche élève de ${esc(fullName)} · Document confidentiel contenant des données personnelles — usage interne uniquement.</footer>
</div>
${opts.autoPrint ? `<script>window.addEventListener("load", function () { setTimeout(function () { window.print(); }, 400); });</script>` : ""}
</body>
</html>`;
}

/** Nom de fichier ASCII sûr pour la fiche. */
export function studentFicheFileName(data: StudentFicheData, ext: string): string {
  const base = `fiche_eleve_${data.student.lastName || ""}_${data.student.firstName || ""}`
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/_+/g, "_")
    .toLowerCase();
  const date = data.generatedAt.toISOString().slice(0, 10);
  return `${base}_${date}.${ext}`;
}
