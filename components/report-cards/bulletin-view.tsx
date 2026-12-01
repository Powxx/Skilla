"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { ArrowLeft, Check, ChevronLeft, ChevronRight, Lock, Printer, Save } from "lucide-react";
import type { BulletinData } from "@/lib/report-cards";
import { saveReportCard, saveSubjectAppraisals } from "@/app/actions/report-cards";
import { SemesterSelect, type SemesterOption } from "./class-cards";

export interface BulletinStudent {
  id: string;
  name: string;
  done: boolean;
}

interface Props {
  mode: "admin" | "teacher";
  basePath: string;
  classId: string;
  className: string;
  semesters: SemesterOption[];
  semesterId: string;
  students: BulletinStudent[];
  studentId: string;
  bulletin: BulletinData;
  /** Matières modifiables. `null` = toutes (administration). */
  editableSubjectIds: string[] | null;
}

function fmt(n: number | null, digits = 2) {
  return n === null ? "—" : n.toFixed(digits);
}

function mean(values: (number | null)[]) {
  const v = values.filter((x): x is number => x !== null);
  return v.length === 0 ? null : v.reduce((a, b) => a + b, 0) / v.length;
}

export default function BulletinView({
  mode,
  basePath,
  classId,
  className,
  semesters,
  semesterId,
  students,
  studentId,
  bulletin,
  editableSubjectIds,
}: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [appraisals, setAppraisals] = useState<Record<string, string>>(() =>
    Object.fromEntries(bulletin.subjects.map((s) => [s.subjectId, s.appraisal]))
  );
  const [savedAppraisals, setSavedAppraisals] = useState(appraisals);
  const [generalAppraisal, setGeneralAppraisal] = useState(bulletin.generalAppraisal);
  const [distinction, setDistinction] = useState(bulletin.distinction);
  const [savedGeneral, setSavedGeneral] = useState({ g: bulletin.generalAppraisal, d: bulletin.distinction });
  const [message, setMessage] = useState<{ type: "ok" | "error"; text: string } | null>(null);

  const editable = useMemo(
    () => (editableSubjectIds === null ? null : new Set(editableSubjectIds)),
    [editableSubjectIds]
  );
  const canEditSubject = (subjectId: string, isDispensed: boolean) =>
    !isDispensed && (editable === null || editable.has(subjectId));

  const changedSubjects = bulletin.subjects.filter(
    (s) => canEditSubject(s.subjectId, s.isDispensed) && appraisals[s.subjectId] !== savedAppraisals[s.subjectId]
  );
  const isDirty =
    changedSubjects.length > 0 ||
    (mode === "admin" && (generalAppraisal !== savedGeneral.g || distinction !== savedGeneral.d));

  useEffect(() => {
    if (!isDirty) return;
    const handler = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isDirty]);

  const index = students.findIndex((s) => s.id === studentId);
  const current = students[index];
  const prev = index > 0 ? students[index - 1] : null;
  const next = index >= 0 && index < students.length - 1 ? students[index + 1] : null;

  const urlFor = (sid: string, sem = semesterId) => `${basePath}/${classId}?semester=${sem}&student=${sid}`;

  const navigate = (url: string) => {
    if (isDirty && !window.confirm("Des modifications ne sont pas enregistrées. Quitter quand même ?")) return;
    router.push(url);
  };

  const save = (thenGoTo?: string) => {
    setMessage(null);
    startTransition(async () => {
      try {
        if (mode === "admin") {
          await saveReportCard({
            studentId,
            semesterId,
            generalAppraisal,
            distinction,
            subjectComments: changedSubjects.map((s) => ({ subjectId: s.subjectId, comment: appraisals[s.subjectId] ?? "" })),
          });
          setSavedGeneral({ g: generalAppraisal, d: distinction });
        } else if (changedSubjects.length > 0) {
          await saveSubjectAppraisals({
            studentId,
            semesterId,
            items: changedSubjects.map((s) => ({ subjectId: s.subjectId, comment: appraisals[s.subjectId] ?? "" })),
          });
        }
        setSavedAppraisals(appraisals);
        if (thenGoTo) {
          router.push(thenGoTo);
        } else {
          setMessage({ type: "ok", text: mode === "admin" ? "Bulletin validé et enregistré." : "Appréciations enregistrées." });
          router.refresh();
        }
      } catch (e) {
        setMessage({ type: "error", text: e instanceof Error ? e.message : "Erreur lors de l'enregistrement." });
      }
    });
  };

  const studentAverage = mean(bulletin.subjects.map((s) => s.average));
  const classAverage = mean(bulletin.subjects.map((s) => s.classAverage));
  const semesterName = semesters.find((s) => s.id === semesterId)?.name ?? "";
  const myCount = editable ? bulletin.subjects.filter((s) => editable.has(s.subjectId)).length : null;

  return (
    <div className="space-y-6">
      <style jsx global>{`
        @media print {
          body * { visibility: hidden; }
          .print-only, .print-only * { visibility: visible; }
          .print-only { position: absolute; left: 0; top: 0; width: 100%; font-size: 9px; }
          .break-inside-avoid { break-inside: avoid; }
          @page { size: portrait; margin: 0.5cm; }
          .print-only h1 { font-size: 16px; margin-bottom: 0.5rem; }
          .print-only table th, .print-only table td { padding-top: 2px !important; padding-bottom: 2px !important; }
        }
      `}</style>

      {/* EN-TÊTE + NAVIGATION ÉLÈVES */}
      <div className="space-y-4 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            onClick={() => navigate(`${basePath}?semester=${semesterId}`)}
            className="flex items-center gap-1.5 text-sm font-bold text-slate-500 transition hover:text-slate-900"
          >
            <ArrowLeft className="h-4 w-4" /> Toutes les classes
          </button>
          <SemesterSelect semesters={semesters} value={semesterId} onChange={(id) => navigate(urlFor(studentId, id))} />
        </div>

        <div className="flex flex-wrap items-center gap-3 rounded-3xl border border-slate-200 bg-white p-3 shadow-sm">
          <button
            onClick={() => prev && navigate(urlFor(prev.id))}
            disabled={!prev || isPending}
            className="rounded-2xl border border-slate-200 p-2.5 text-slate-600 transition hover:bg-slate-50 disabled:opacity-30"
            aria-label="Élève précédent"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <div className="min-w-0 flex-1">
            <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
              {className} · Élève {index + 1} / {students.length}
            </div>
            <select
              className="mt-0.5 w-full max-w-md truncate rounded-xl border-0 bg-transparent p-0 text-xl font-black text-slate-900 focus:ring-0"
              value={studentId}
              onChange={(e) => navigate(urlFor(e.target.value))}
              aria-label="Élève"
            >
              {students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.done ? "✓ " : ""}
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          {current?.done && (
            <span className="flex items-center gap-1 rounded-full bg-emerald-50 px-3 py-1 text-[10px] font-black uppercase text-emerald-700">
              <Check className="h-3 w-3" /> {mode === "admin" ? "Validé" : "Complet"}
            </span>
          )}
          <button
            onClick={() => next && navigate(urlFor(next.id))}
            disabled={!next || isPending}
            className="rounded-2xl border border-slate-200 p-2.5 text-slate-600 transition hover:bg-slate-50 disabled:opacity-30"
            aria-label="Élève suivant"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[220px_1fr] print:hidden">
        {/* LISTE DES ÉLÈVES */}
        <aside className="hidden max-h-[70vh] overflow-y-auto rounded-3xl border border-slate-200 bg-white p-2 shadow-sm lg:block">
          {students.map((s) => (
            <button
              key={s.id}
              onClick={() => s.id !== studentId && navigate(urlFor(s.id))}
              className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold transition ${
                s.id === studentId ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              <span className="truncate">{s.name}</span>
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${s.done ? "bg-emerald-500" : "bg-slate-200"}`}
                title={s.done ? (mode === "admin" ? "Validé" : "Complet") : "À faire"}
              />
            </button>
          ))}
        </aside>

        {/* BULLETIN */}
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-4">
            <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Moyenne élève</div>
              <div className="mt-1 text-3xl font-black text-blue-600">{fmt(studentAverage)}</div>
            </div>
            <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Moyenne classe</div>
              <div className="mt-1 text-3xl font-black text-slate-900">{fmt(classAverage)}</div>
            </div>
          </div>

          <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/50 px-6 py-4">
              <h2 className="font-bold text-slate-900">Matières</h2>
              {myCount !== null && (
                <span className="text-[11px] font-bold text-slate-400">
                  Vous pouvez renseigner {myCount} matière{myCount > 1 ? "s" : ""}
                </span>
              )}
            </div>
            {bulletin.subjects.length === 0 ? (
              <div className="p-8 text-center text-sm italic text-slate-400">Aucune matière trouvée pour cette classe.</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {bulletin.subjects.map((s) => {
                  const canEdit = canEditSubject(s.subjectId, s.isDispensed);
                  const isMine = editable?.has(s.subjectId);
                  return (
                    <div
                      key={s.subjectId}
                      className={`grid gap-3 px-6 py-4 md:grid-cols-[1fr_auto] ${isMine ? "bg-blue-50/40" : ""}`}
                    >
                      <div className="min-w-0 space-y-2">
                        <div className="flex items-baseline justify-between gap-3 md:block">
                          <div>
                            <div className="font-bold text-slate-800">
                              {s.subjectName}
                              {isMine && (
                                <span className="ml-2 rounded-full bg-blue-100 px-2 py-0.5 text-[9px] font-black uppercase text-blue-700">
                                  Ma matière
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] font-medium text-slate-400">{s.teacherNames}</div>
                          </div>
                        </div>
                        {s.isDispensed ? (
                          <div className="text-xs italic text-slate-400">Dispensé(e)</div>
                        ) : canEdit ? (
                          <textarea
                            className="w-full rounded-xl border-slate-200 p-2 text-xs focus:ring-blue-500/20"
                            rows={2}
                            placeholder="Appréciation de la matière…"
                            value={appraisals[s.subjectId] ?? ""}
                            onChange={(e) => setAppraisals((a) => ({ ...a, [s.subjectId]: e.target.value }))}
                          />
                        ) : (
                          <div className="flex items-start gap-1.5 text-xs italic text-slate-500">
                            <Lock className="mt-0.5 h-3 w-3 shrink-0 text-slate-300" />
                            <span>{appraisals[s.subjectId] || "Pas encore d'appréciation."}</span>
                          </div>
                        )}
                      </div>
                      <div className="flex gap-6 text-right md:flex-col md:gap-1">
                        <div>
                          <div className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Élève</div>
                          <div className="text-lg font-black text-blue-600">{s.isDispensed ? "—" : fmt(s.average)}</div>
                        </div>
                        <div>
                          <div className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Classe</div>
                          <div className="text-sm font-bold text-slate-500">{fmt(s.classAverage)}</div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <div>
              <label className="mb-2 block text-[10px] font-bold uppercase tracking-widest text-slate-400">
                Appréciation générale
              </label>
              {mode === "admin" ? (
                <textarea
                  className="h-28 w-full rounded-2xl border-slate-200 text-sm focus:ring-blue-500/20"
                  placeholder="Bilan du semestre…"
                  value={generalAppraisal}
                  onChange={(e) => setGeneralAppraisal(e.target.value)}
                />
              ) : (
                <p className="text-sm italic text-slate-500">{generalAppraisal || "Rédigée par l'administration."}</p>
              )}
            </div>
            <div>
              <label className="mb-2 block text-[10px] font-bold uppercase tracking-widest text-slate-400">
                Distinction / Mention
              </label>
              {mode === "admin" ? (
                <input
                  type="text"
                  className="w-full rounded-xl border-slate-200 text-sm focus:ring-blue-500/20"
                  placeholder="Ex : Félicitations, Compliments…"
                  value={distinction}
                  onChange={(e) => setDistinction(e.target.value)}
                />
              ) : (
                <p className="text-sm italic text-slate-500">{distinction || "—"}</p>
              )}
            </div>
          </div>

          {message && (
            <div
              className={`rounded-2xl px-4 py-3 text-sm font-semibold ${
                message.type === "ok" ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"
              }`}
            >
              {message.text}
            </div>
          )}

          <div className="flex flex-wrap gap-3">
            {(mode === "admin" || (myCount ?? 0) > 0) && (
              <>
                <button
                  onClick={() => save()}
                  disabled={isPending || (mode === "teacher" && !isDirty)}
                  className="flex flex-1 items-center justify-center gap-2 rounded-2xl bg-blue-600 py-3.5 font-bold text-white shadow-lg shadow-blue-500/20 transition hover:bg-blue-700 disabled:opacity-50"
                >
                  <Save className="h-4 w-4" />
                  {isPending ? "Enregistrement…" : mode === "admin" ? "Valider et enregistrer" : "Enregistrer mes appréciations"}
                </button>
                {next && (
                  <button
                    onClick={() => save(urlFor(next.id))}
                    disabled={isPending}
                    className="flex items-center justify-center gap-2 rounded-2xl bg-slate-900 px-5 py-3.5 font-bold text-white transition hover:bg-slate-800 disabled:opacity-50"
                  >
                    Enregistrer et suivant <ChevronRight className="h-4 w-4" />
                  </button>
                )}
              </>
            )}
            <button
              onClick={() => window.print()}
              className="flex items-center gap-2 rounded-2xl bg-slate-100 px-5 py-3.5 font-bold text-slate-600 transition hover:bg-slate-200"
              title="Imprimer le bulletin"
            >
              <Printer className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* VERSION IMPRIMABLE */}
      <div className="print-only hidden bg-white p-8 print:block">
        <div className="mx-auto max-w-4xl space-y-8">
          <header className="break-inside-avoid flex items-start justify-between border-b-2 border-slate-900 pb-6">
            <div className="flex items-center gap-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/ECMA - Logo noir.png" alt="Logo Établissement" className="h-16 w-auto" />
              <div>
                <h1 className="text-3xl font-black text-slate-900">BULLETIN SCOLAIRE</h1>
                <p className="mt-1 text-lg text-slate-500">{semesterName}</p>
              </div>
            </div>
            <div className="text-right">
              <p className="text-xl font-bold text-slate-900">ECM Academie</p>
              <p className="text-xs text-slate-500">Portail Académique</p>
            </div>
          </header>

          <section className="break-inside-avoid grid grid-cols-2 gap-8">
            <div>
              <h3 className="mb-1 text-[9px] font-black uppercase tracking-widest text-slate-400">Élève</h3>
              <p className="text-xl font-black text-slate-900">{current?.name}</p>
              <p className="text-sm font-medium text-slate-500">Classe : {className}</p>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4 text-right">
                <h3 className="mb-1 text-[9px] font-black uppercase tracking-widest text-slate-400">Moy. Élève</h3>
                <p className="text-3xl font-black text-blue-600">{fmt(studentAverage, 1)}</p>
              </div>
              <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4 text-right">
                <h3 className="mb-1 text-[9px] font-black uppercase tracking-widest text-slate-400">Moy. Classe</h3>
                <p className="text-3xl font-black text-slate-900">{fmt(classAverage, 1)}</p>
              </div>
            </div>
          </section>

          <section className="break-inside-avoid">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b-2 border-slate-900">
                  <th className="py-3 text-left text-[10px] font-black uppercase tracking-widest text-slate-900">Matière</th>
                  <th className="py-3 text-right text-[10px] font-black uppercase tracking-widest text-slate-900">Moy. Élève</th>
                  <th className="py-3 text-right text-[10px] font-black uppercase tracking-widest text-slate-900">Moy. Classe</th>
                  <th className="py-3 text-right text-[10px] font-black uppercase tracking-widest text-slate-900">Appréciation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {bulletin.subjects.map((s) => (
                  <tr key={s.subjectId} className="break-inside-avoid">
                    <td className="py-4">
                      <div className="font-bold text-slate-900">{s.subjectName}</div>
                      <div className="text-[9px] uppercase tracking-widest text-slate-400">{s.teacherNames}</div>
                    </td>
                    <td className="py-4 text-right font-black text-blue-600">{s.isDispensed ? "—" : fmt(s.average, 1)}</td>
                    <td className="py-4 text-right font-bold text-slate-500">{fmt(s.classAverage, 1)}</td>
                    <td className="max-w-xs py-4 text-right text-xs italic text-slate-500">
                      {s.isDispensed ? "Dispensé(e)" : appraisals[s.subjectId] || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="break-inside-avoid rounded-2xl bg-slate-900 p-6 text-white shadow-lg">
            <h3 className="mb-2 text-[9px] font-black uppercase tracking-widest text-white/50">Bilan de l&apos;établissement</h3>
            <p className="text-base font-medium leading-relaxed">{generalAppraisal ? `“${generalAppraisal}”` : "—"}</p>
            {distinction && (
              <div className="mt-4 border-t border-white/10 pt-4">
                <p className="text-xs font-black uppercase tracking-[0.2em] text-blue-400">Mention : {distinction}</p>
              </div>
            )}
          </section>

          <footer className="break-inside-avoid flex items-end justify-between border-t border-slate-100 pt-8">
            <div className="text-[10px] text-slate-400">
              Document généré le {format(new Date(), "dd MMMM yyyy HH:mm", { locale: fr })}
            </div>
            <div className="w-48 text-center">
              <p className="mb-8 text-[9px] font-black uppercase tracking-widest text-slate-400">Cachet et Signature</p>
              <div className="h-px w-full bg-slate-300"></div>
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
}
