"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ChevronRight, Eye, EyeOff, Users } from "lucide-react";
import type { ClassBulletinSummary } from "@/lib/report-cards";

export interface SemesterOption {
  id: string;
  name: string;
  schoolYear?: string | null;
}

export function SemesterSelect({
  semesters,
  value,
  onChange,
}: {
  semesters: SemesterOption[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <select
      className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 focus:ring-blue-500/20"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-label="Semestre"
    >
      {semesters.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name}
          {s.schoolYear ? ` (${s.schoolYear})` : ""}
        </option>
      ))}
    </select>
  );
}

interface Props {
  classes: ClassBulletinSummary[];
  semesters: SemesterOption[];
  semesterId: string;
  basePath: string;
  mode: "admin" | "teacher";
  onToggleVisibility?: (classId: string, semesterId: string, visible: boolean) => Promise<unknown>;
  onToggleAll?: (semesterId: string, visible: boolean) => Promise<unknown>;
}

function ProgressBar({ value, max, tone }: { value: number; max: number; tone: "blue" | "emerald" }) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0;
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
      <div
        className={`h-full rounded-full ${tone === "emerald" ? "bg-emerald-500" : "bg-blue-500"}`}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

export default function ClassCards({
  classes,
  semesters,
  semesterId,
  basePath,
  mode,
  onToggleVisibility,
  onToggleAll,
}: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [visibility, setVisibility] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(classes.map((c) => [c.id, c.reportCardsVisible]))
  );

  const toggle = (classId: string) => {
    if (!onToggleVisibility) return;
    const next = !visibility[classId];
    setVisibility((v) => ({ ...v, [classId]: next }));
    startTransition(async () => {
      await onToggleVisibility(classId, semesterId, next);
    });
  };

  const toggleAll = (visible: boolean) => {
    if (!onToggleAll) return;
    setVisibility(Object.fromEntries(classes.map((c) => [c.id, visible])));
    startTransition(async () => {
      await onToggleAll(semesterId, visible);
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center gap-3">
          <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Semestre</span>
          <SemesterSelect
            semesters={semesters}
            value={semesterId}
            onChange={(id) => router.push(`${basePath}?semester=${id}`)}
          />
        </div>
        {mode === "admin" && onToggleAll && (
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Visibilité de cette période</span>
            <button
              onClick={() => toggleAll(true)}
              disabled={isPending}
              className="rounded-xl border border-emerald-100 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50"
            >
              Tout afficher
            </button>
            <button
              onClick={() => toggleAll(false)}
              disabled={isPending}
              className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-600 transition hover:bg-slate-100 disabled:opacity-50"
            >
              Tout masquer
            </button>
          </div>
        )}
      </div>

      {classes.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-slate-200 bg-white p-12 text-center text-sm italic text-slate-400">
          {mode === "teacher" ? "Vous n'avez aucune classe avec des cours assurés." : "Aucune classe."}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {classes.map((c) => {
            const visible = visibility[c.id];
            const complete = c.studentCount > 0 && c.validatedCount === c.studentCount;
            return (
              <div
                key={c.id}
                className="group relative flex flex-col rounded-3xl border border-slate-200 bg-white shadow-sm transition hover:-translate-y-0.5 hover:border-blue-300 hover:shadow-md"
              >
                <Link
                  href={`${basePath}/${c.id}?semester=${semesterId}`}
                  className="flex flex-1 flex-col gap-4 p-5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-lg font-black text-slate-900">{c.name}</h3>
                      <p className="mt-0.5 flex items-center gap-1 text-xs font-medium text-slate-400">
                        <Users className="h-3.5 w-3.5" />
                        {c.studentCount} élève{c.studentCount > 1 ? "s" : ""}
                      </p>
                    </div>
                    <ChevronRight className="h-5 w-5 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-blue-500" />
                  </div>

                  {mode === "teacher" && c.appraisalsExpected !== undefined && (
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-[11px] font-bold">
                        <span className="text-slate-500">Mes appréciations</span>
                        <span className="text-blue-600">
                          {c.appraisalsDone} / {c.appraisalsExpected}
                        </span>
                      </div>
                      <ProgressBar value={c.appraisalsDone ?? 0} max={c.appraisalsExpected} tone="blue" />
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <div className="flex justify-between text-[11px] font-bold">
                      <span className="text-slate-500">Bulletins validés</span>
                      <span className={complete ? "text-emerald-600" : "text-orange-600"}>
                        {c.validatedCount} / {c.studentCount}
                      </span>
                    </div>
                    <ProgressBar value={c.validatedCount} max={c.studentCount} tone="emerald" />
                  </div>
                </Link>

                {mode === "admin" && onToggleVisibility && (
                  <div className="border-t border-slate-100 px-5 py-3">
                    <button
                      onClick={() => toggle(c.id)}
                      disabled={isPending}
                      className={`flex items-center gap-1.5 text-[11px] font-bold transition ${
                        visible ? "text-emerald-600 hover:text-emerald-700" : "text-slate-400 hover:text-slate-600"
                      }`}
                    >
                      {visible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                      {visible ? "Période publiée aux élèves et parents" : "Période masquée aux élèves et parents"}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
