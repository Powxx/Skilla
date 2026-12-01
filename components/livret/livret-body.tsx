"use client";

import React, { useState, useTransition } from 'react';
import { format } from 'date-fns';
import { LIVRET_COMMENT_MAX_LENGTH, LIVRET_LEVELS, LIVRET_LEVEL_CHOICES, livretLevel } from '@/lib/livret';

type Category = 'SCHOOL' | 'ENTERPRISE';

type Competency = {
  id: string;
  name: string;
  level: number;
  category?: string;
  lastUpdated: string;
};

type Props = {
  studentName: string;
  competencies: Competency[];
  isEditable?: boolean;
  onUpdate?: (id: string, newLevel: number) => void;
  /** Libellé de la période (semestre) affiché sur l'impression. */
  periodLabel?: string;
  /** Commentaires généraux de la période, par partie. Seules les parties présentes sont affichées. */
  comments?: Partial<Record<Category, string | null>>;
  /** Partie dont le commentaire est modifiable par l'utilisateur courant. */
  editableCommentCategory?: Category;
  onSaveComment?: (comment: string) => Promise<void>;
  /** Affiche le bouton et la vue d'impression (désactiver quand plusieurs livrets sont sur la même page). */
  printable?: boolean;
  /** Compétences à imprimer si différentes de celles affichées à l'écran. */
  printCompetencies?: Competency[];
  /** Commentaires à imprimer si différents de ceux affichés à l'écran. */
  printComments?: Partial<Record<Category, string | null>>;
};

const CATEGORY_LABEL: Record<Category, string> = { SCHOOL: 'École', ENTERPRISE: 'Entreprise' };

const UNKNOWN_STATUS = { label: "Inconnu", short: "?", color: "text-slate-400", bg: "bg-slate-50 border-slate-100", bar: "bg-slate-200" };

function statusOf(level: number) {
  return LIVRET_LEVELS[level] || UNKNOWN_STATUS;
}

function baseName(name: string) {
  return name.replace(' (École)', '').replace(' (Entreprise)', '');
}

function CommentEditor({ category, initial, onSave }: { category: Category; initial: string; onSave: (c: string) => Promise<void> }) {
  const [value, setValue] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [isPending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const dirty = value.trim() !== saved.trim();

  const save = () => {
    startTransition(async () => {
      try {
        await onSave(value);
        setSaved(value);
        setMessage({ ok: true, text: 'Commentaire enregistré.' });
      } catch (error) {
        setMessage({ ok: false, text: error instanceof Error ? error.message : "Erreur lors de l'enregistrement." });
      }
    });
  };

  return (
    <div className="space-y-3">
      <textarea
        value={value}
        onChange={(e) => { setValue(e.target.value); setMessage(null); }}
        maxLength={LIVRET_COMMENT_MAX_LENGTH}
        rows={5}
        placeholder={`Commentaire général ${category === 'SCHOOL' ? "de l'école" : "de l'entreprise"} pour cette période…`}
        className="w-full rounded-2xl border border-slate-200 p-4 text-sm text-slate-800 focus:border-slate-900 focus:ring-slate-900"
      />
      <div className="flex items-center justify-between gap-4">
        <span className={`text-xs font-medium ${message ? (message.ok ? 'text-emerald-600' : 'text-red-600') : 'text-slate-400'}`}>
          {message?.text ?? `${value.length} / ${LIVRET_COMMENT_MAX_LENGTH}`}
        </span>
        <button
          type="button"
          onClick={save}
          disabled={!dirty || isPending}
          className="bg-slate-900 text-white px-4 py-2 rounded-xl text-xs font-bold disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {isPending ? 'Enregistrement…' : 'Enregistrer le commentaire'}
        </button>
      </div>
    </div>
  );
}

export default function LivretBody({
  studentName,
  competencies,
  isEditable,
  onUpdate,
  periodLabel,
  comments,
  editableCommentCategory,
  onSaveComment,
  printable = true,
  printCompetencies,
  printComments,
}: Props) {
  const toPrint = printCompetencies ?? competencies;

  // Grouper les compétences par nom pour le tableau comparatif
  const competencyGroups = toPrint.reduce((acc, c) => {
    const name = baseName(c.name);
    if (!acc[name]) acc[name] = { SCHOOL: null, ENTERPRISE: null };
    if (c.category === 'SCHOOL' || c.category === 'ENTERPRISE') acc[name][c.category] = livretLevel(c.level);
    return acc;
  }, {} as Record<string, Record<Category, number | null>>);

  const printCategories = (['SCHOOL', 'ENTERPRISE'] as Category[]).filter((cat) => toPrint.some((c) => c.category === cat));
  if (printCategories.length === 0) printCategories.push('SCHOOL', 'ENTERPRISE');

  const commentCategories = (['SCHOOL', 'ENTERPRISE'] as Category[]).filter(
    (cat) => (comments && cat in comments) || cat === editableCommentCategory
  );
  const commentsToPrint = printComments ?? comments;
  // Toujours un cadre de commentaire par partie imprimée (vide si rien n'a été saisi)
  const printCommentCategories = Array.from(new Set([...printCategories, ...(Object.keys(commentsToPrint ?? {}) as Category[])]));

  return (
    <div className="space-y-8 animate-in fade-in duration-700">
      <style jsx global>{`
        @media print {
          .no-print { display: none !important; }
          .print-only { display: block !important; }
          @page { size: portrait; margin: 1cm; }
          body { font-size: 10px; overflow: hidden !important; }
          .break-avoid { break-inside: avoid; }
          *::-webkit-scrollbar { display: none; }
          * { scrollbar-width: none; }
        }
      `}</style>

      {/* Header écran */}
      <header className="flex justify-between items-end no-print">
        <div>
          <h2 className="text-2xl font-black text-slate-900">Livret d'Apprentissage</h2>
          <p className="text-sm text-slate-500 font-medium">Suivi des compétences pour {studentName}</p>
        </div>
        {printable && (
          <button onClick={() => window.print()} className="bg-slate-900 text-white px-4 py-2 rounded-xl text-xs font-bold">Imprimer</button>
        )}
      </header>

      {/* Vue écran */}
      <div className="grid gap-4 no-print">
        {competencies.map((c) => {
          const level = livretLevel(c.level);
          const status = statusOf(level);
          return (
            <div key={c.id} className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div className="flex-1">
                <h4 className="font-bold text-slate-900 text-lg">
                  {c.name}
                  {c.category && !isEditable && <span className="text-[10px] text-slate-400"> ({CATEGORY_LABEL[c.category as Category] ?? c.category})</span>}
                </h4>
                <div className="flex items-center gap-2 mt-2">
                  <span className={`inline-flex items-center px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider border ${status.bg} ${status.color}`}>
                    {status.label}
                  </span>
                </div>
              </div>
              {isEditable && onUpdate && (
                <div className="flex flex-wrap items-center gap-2 bg-slate-50 p-2 rounded-2xl border border-slate-100">
                  {LIVRET_LEVEL_CHOICES.map((l) => (
                    <button
                      key={l}
                      type="button"
                      onClick={() => onUpdate(c.id, l)}
                      title={LIVRET_LEVELS[l].label}
                      className={`h-10 px-4 rounded-xl text-xs font-bold transition ${level === l ? 'bg-slate-900 text-white shadow-lg' : 'text-slate-500 hover:bg-white'}`}
                    >
                      {LIVRET_LEVELS[l].short}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}

        {competencies.length === 0 && (
          <div className="py-16 text-center border-2 border-dashed border-slate-200 rounded-3xl text-sm text-slate-400">
            Aucune compétence définie pour cette classe.
          </div>
        )}
      </div>

      {/* Commentaires généraux (écran) */}
      {commentCategories.length > 0 && (
        <div className="grid gap-4 no-print">
          {commentCategories.map((cat) => {
            const text = comments?.[cat] ?? '';
            const editable = cat === editableCommentCategory && !!onSaveComment;
            return (
              <div key={cat} className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-3">
                <h4 className="font-bold text-slate-900">
                  Commentaire général — {CATEGORY_LABEL[cat]}
                  {periodLabel && <span className="text-xs font-medium text-slate-400"> · {periodLabel}</span>}
                </h4>
                {editable ? (
                  <CommentEditor key={`${cat}-${text}`} category={cat} initial={text} onSave={onSaveComment!} />
                ) : text ? (
                  <p className="text-sm text-slate-700 whitespace-pre-line">{text}</p>
                ) : (
                  <p className="text-sm italic text-slate-400">Aucun commentaire pour cette période.</p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Vue Impression */}
      {printable && (
        <div className="hidden print:block print-only">
          <div className="flex items-center gap-4 mb-6">
            <img src="/ECMA - Logo noir.png" alt="Logo Établissement" className="h-16 w-auto" />
            <div>
              <h1 className="text-xl font-black text-slate-900 break-avoid">LIVRET D'APPRENTISSAGE - {studentName}</h1>
              {periodLabel && <p className="text-xs font-bold text-slate-600">Période : {periodLabel}</p>}
            </div>
          </div>

          <table className="w-full border-collapse border border-slate-300 text-[10px]">
            <thead>
              <tr className="bg-slate-100">
                <th className="border p-2 text-left">Compétence</th>
                {printCategories.map((cat) => (
                  <th key={cat} className="border p-2 text-center w-32">{CATEGORY_LABEL[cat]}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Object.entries(competencyGroups).map(([name, data]) => (
                <tr key={name} className="break-avoid">
                  <td className="border p-2 font-bold">{name}</td>
                  {printCategories.map((cat) => (
                    <td key={cat} className="border p-2 text-center">
                      {data[cat] !== null ? statusOf(data[cat]!).label : '—'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>

          {/* Commentaires généraux */}
          <div className="mt-6 space-y-3">
            {printCommentCategories.map((cat) => {
              const text = commentsToPrint?.[cat] ?? '';
              return (
                <div key={cat} className="border border-slate-300 rounded p-3 break-avoid">
                  <p className="text-[10px] font-black uppercase tracking-wider text-slate-700 mb-1">
                    Commentaire général — {CATEGORY_LABEL[cat]}
                  </p>
                  <p className="text-[10px] text-slate-800 whitespace-pre-line min-h-[48px]">{text}</p>
                </div>
              );
            })}
          </div>

          {/* Signatures */}
          <div className="mt-8 break-avoid">
            <p className="text-[10px] font-black uppercase tracking-wider text-slate-700 mb-2">Signatures</p>
            <div className="grid grid-cols-3 gap-3">
              {["L'entreprise (tuteur)", 'Les formateurs professionnels', 'La direction'].map((who) => (
                <div key={who} className="border border-slate-300 rounded p-3 text-[10px]">
                  <p className="font-bold text-slate-900 mb-2">{who}</p>
                  <p className="text-slate-600">Nom :</p>
                  <p className="text-slate-600 mt-2">Date :</p>
                  <p className="text-slate-600 mt-2">Signature :</p>
                  <div className="h-20" />
                </div>
              ))}
            </div>
          </div>

          <div className="mt-8 pt-4 border-t text-right text-[9px] text-slate-400 break-avoid">
            Document généré le {format(new Date(), 'dd/MM/yyyy HH:mm')}
          </div>
        </div>
      )}
    </div>
  );
}
