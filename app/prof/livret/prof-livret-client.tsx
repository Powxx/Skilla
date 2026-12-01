"use client";

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import LivretBody from '@/components/livret/livret-body';
import type { LivretStudentData } from '@/lib/livret-data';
import { updateSkillLevel, saveLivretComment } from './actions';

type Student = { id: string; name: string; className?: string };
type Semester = { id: string; name: string; schoolYear?: { name: string } | null };

type Props = {
  students: Student[];
  /** Livrets de tous les élèves pour la période (le changement d'élève se fait sans recharger). */
  livrets: Record<string, LivretStudentData>;
  initialStudentId: string;
  selectedSemesterId: string;
  semesters: Semester[];
  category: 'SCHOOL' | 'ENTERPRISE';
};

export default function ProfLivretClient({ students, livrets, initialStudentId, selectedSemesterId, semesters, category }: Props) {
  const router = useRouter();
  const [isNavigating, startNavigation] = useTransition();
  const [, startSaving] = useTransition();

  const [selectedStudentId, setSelectedStudentId] = useState(initialStudentId);
  const [data, setData] = useState(livrets);

  // Resynchroniser après un rechargement serveur (changement de période, router.refresh)
  const [prevLivrets, setPrevLivrets] = useState(livrets);
  if (livrets !== prevLivrets) {
    setPrevLivrets(livrets);
    setData(livrets);
  }
  const [prevInitialStudentId, setPrevInitialStudentId] = useState(initialStudentId);
  if (initialStudentId !== prevInitialStudentId) {
    setPrevInitialStudentId(initialStudentId);
    setSelectedStudentId(initialStudentId);
  }

  const basePath = `/${category === 'SCHOOL' ? 'prof' : 'employer'}/livret`;
  const current = data[selectedStudentId];
  const selectedStudent = students.find((s) => s.id === selectedStudentId);
  const selectedSemester = semesters.find((s) => s.id === selectedSemesterId);
  const periodLabel = selectedSemester ? `${selectedSemester.name}${selectedSemester.schoolYear?.name ? ` (${selectedSemester.schoolYear.name})` : ''}` : undefined;

  const selectStudent = (studentId: string) => {
    setSelectedStudentId(studentId);
    // Met l'URL à jour (lien partageable, rechargement) sans aller-retour serveur
    window.history.replaceState(null, '', `${basePath}?studentId=${studentId}&semesterId=${selectedSemesterId}`);
  };

  const changeSemester = (semesterId: string) => {
    startNavigation(() => {
      router.push(`${basePath}?studentId=${selectedStudentId}&semesterId=${semesterId}`);
    });
  };

  const onUpdate = (competencyId: string, level: number) => {
    const studentId = selectedStudentId;
    const comp = data[studentId]?.evaluations.find((e) => e.id === competencyId);
    if (!comp) return;
    const previous = data;

    // Mise à jour optimiste
    setData((d) => ({
      ...d,
      [studentId]: { ...d[studentId], evaluations: d[studentId].evaluations.map((e) => (e.id === competencyId ? { ...e, level } : e)) },
    }));

    startSaving(async () => {
      try {
        await updateSkillLevel(studentId, comp.name, level, category, selectedSemesterId);
      } catch {
        setData(previous);
        alert("Erreur lors de la mise à jour");
      }
    });
  };

  const onSaveComment = async (comment: string) => {
    const studentId = selectedStudentId;
    await saveLivretComment(studentId, selectedSemesterId, category, comment);
    setData((d) => ({ ...d, [studentId]: { ...d[studentId], comment: comment.trim() } }));
  };

  return (
    <div className="grid gap-8 lg:grid-cols-4">
      <div className="lg:col-span-1 space-y-4">
        <h3 className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-2">Configuration</h3>
        <select
          className="w-full rounded-xl border-slate-200 text-sm p-3"
          value={selectedSemesterId}
          onChange={(e) => changeSemester(e.target.value)}
          disabled={isNavigating}
        >
          {semesters.map((s) => <option key={s.id} value={s.id}>{s.name}{s.schoolYear?.name ? ` (${s.schoolYear.name})` : ''}</option>)}
        </select>

        <h3 className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-2 mt-4">Choisir un élève</h3>
        <div className="space-y-2 max-h-[60vh] overflow-y-auto pr-2 custom-scrollbar">
          {students.map((s) => (
            <button
              key={s.id}
              onClick={() => selectStudent(s.id)}
              className={`w-full text-left p-4 rounded-2xl border transition ${selectedStudentId === s.id ? 'bg-slate-900 border-slate-900 text-white shadow-lg' : 'bg-white border-slate-100 text-slate-600 hover:border-slate-300'}`}
            >
              <div className="font-bold text-sm">{s.name}</div>
              <div className="text-[10px] mt-1 text-slate-400">{s.className}</div>
            </button>
          ))}
        </div>
      </div>

      <div className={`lg:col-span-3 space-y-8 transition-opacity ${isNavigating ? 'opacity-50 pointer-events-none' : ''}`}>
        {current ? (
          <LivretBody
            key={selectedStudentId}
            studentName={selectedStudent?.name || "L'élève"}
            competencies={current.evaluations}
            isEditable={true}
            periodLabel={periodLabel}
            comments={{ [category]: current.comment }}
            editableCommentCategory={category}
            onSaveComment={onSaveComment}
            onUpdate={onUpdate}
          />
        ) : (
          <div className="p-12 text-center text-slate-500 italic bg-white rounded-3xl border border-slate-200">
            Le livret d'apprentissage est réservé aux alternants.
          </div>
        )}
      </div>
    </div>
  );
}
