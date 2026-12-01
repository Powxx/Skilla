"use client";

import React, { useState, useEffect, useRef } from 'react';
import FullCalendar from '@fullcalendar/react';
import timeGridPlugin from '@fullcalendar/timegrid';
import interactionPlugin, { Draggable } from '@fullcalendar/interaction';
import frLocale from '@fullcalendar/core/locales/fr';
import { startOfWeek, format, isWithinInterval, parseISO, endOfWeek, addWeeks, setHours, setMinutes, isSameDay } from 'date-fns';
import { fr } from 'date-fns/locale';
import { massDeleteLessons, massDuplicateLessons, getLessonsForTimeframe } from '@/app/actions/planning-mass-actions';

interface AdvancedPlanningClientProps {
  classes: { id: string; name: string }[];
  teachers: { id: string; firstName: string | null; lastName: string | null; subjects: any[] }[];
  subjects: { id: string; name: string }[];
  rooms: { id: string; name: string }[];
}

export default function AdvancedPlanningClient({ classes, teachers, subjects, rooms }: AdvancedPlanningClientProps) {
  // Left Column: Configuration Form
  const [config, setConfig] = useState({
    duration: "02:00",
    teacherId: "",
    subjectId: "",
    classId: "",
    roomId: "",
    periodicity: "none",
    occurrences: 5,
    isFree: false,
    customSubject: "",
    customTeacher: ""
  });

  const selectedTeacher = teachers.find(t => t.id === config.teacherId);
  const selectedSubject = config.isFree ? { name: config.customSubject || "Cours libre" } : subjects.find(s => s.id === config.subjectId);
  const selectedClass = classes.find(c => c.id === config.classId);
  const selectedRoom = rooms.find(r => r.id === config.roomId);

  // Middle Column: Calendar state
  const calendarRef = useRef<FullCalendar>(null);
  const calendarContainerRef = useRef<HTMLDivElement>(null);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [currentDate, setCurrentDate] = useState(new Date());
  const [events, setEvents] = useState<any[]>([]);
  const [holidays, setHolidays] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  // Right Column: Filters and Stats
  const [viewFilter, setViewFilter] = useState({ type: 'class', id: '' });

  // Event Modal state
  const [selectedEvent, setSelectedEvent] = useState<any>(null);
  const [eventFormData, setEventFormData] = useState({
    isCancelled: false,
    substituteId: "",
    subjectId: "",
    roomId: "",
    updateSeries: false,
    updateGroup: false
  });

  // Mass Actions Modal state
  const [showMassActions, setShowMassActions] = useState(false);
  const [massActionTab, setMassActionTab] = useState<'delete' | 'duplicate'>('delete');
  const [massDeleteDate, setMassDeleteDate] = useState('');
  const [massDeleteConfirm, setMassDeleteConfirm] = useState('');
  
  const [massDupStart, setMassDupStart] = useState('');
  const [massDupEnd, setMassDupEnd] = useState('');
  const [massDupClass, setMassDupClass] = useState('');
  const [massDupTeacher, setMassDupTeacher] = useState('');
  const [massDupRoom, setMassDupRoom] = useState('');
  const [massDupOccurrences, setMassDupOccurrences] = useState(5);
  const [massDupInterval, setMassDupInterval] = useState(1);
  const [isMassActionPending, setIsMassActionPending] = useState(false);

  const fetchHolidays = async () => {
    try {
      const res = await fetch('/api/admin/holidays');
      const data = await res.json();
      if (Array.isArray(data)) setHolidays(data);
    } catch (err) {
      console.error("Erreur holidays:", err);
    }
  };

  const handleExportPDF = async () => {
    if (!calendarContainerRef.current) return;
    setIsGeneratingPdf(true);

    try {
      const headerToolbar = calendarContainerRef.current.querySelector('.fc-header-toolbar') as HTMLElement;
      if (headerToolbar) headerToolbar.style.display = 'none';

      // Chargées à la demande : ~500 ko qui ne pèsent plus sur le chargement initial de la page
      const [{ default: html2canvas }, { default: jsPDF }] = await Promise.all([
        import("html2canvas-pro"),
        import("jspdf"),
      ]);
      const canvas = await html2canvas(calendarContainerRef.current, {
        scale: 2,
        useCORS: true,
        logging: false,
        backgroundColor: "#ffffff"
      });

      if (headerToolbar) headerToolbar.style.display = '';

      const imgData = canvas.toDataURL("image/png");
      const pdf = new jsPDF({
        orientation: "landscape",
        unit: "px",
        format: [canvas.width, canvas.height]
      });

      pdf.addImage(imgData, "PNG", 0, 0, canvas.width, canvas.height);
      pdf.save(`emploi-du-temps-admin-${new Date().toISOString().split('T')[0]}.pdf`);
    } catch (error) {
      console.error("Erreur PDF:", error);
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  useEffect(() => {
    fetchHolidays();
  }, []);

  useEffect(() => {
    let draggableEl = document.getElementById('external-events');
    if (draggableEl) {
      const draggable = new Draggable(draggableEl, {
        itemSelector: '.fc-event',
        eventData: function(eventEl) {
          const duration = eventEl.getAttribute('data-duration');
          const propsStr = eventEl.getAttribute('data-props');
          if (!propsStr) return false;
          
          const props = JSON.parse(propsStr);
          
          return {
            title: eventEl.innerText,
            duration: duration || "02:00",
            create: true,
            extendedProps: props
          };
        }
      });
      return () => draggable.destroy();
    }
  }, [config]);

  // Fetch events based on current date
  const fetchLessons = async (date: Date) => {
    setLoading(true);
    const monday = format(startOfWeek(date, { weekStartsOn: 1 }), 'yyyy-MM-dd');
    
    try {
      const params = new URLSearchParams();
      params.set('date', monday);
      // Fetch ALL lessons to compute stats and detect conflicts
      // we do not filter server side here to allow the client to know everything about the week
      
      const response = await fetch(`/api/lessons?${params.toString()}`);
      const data = await response.json();
      if (Array.isArray(data)) {
        setEvents(data);
      }
    } catch (error) {
      console.error("Erreur emploi du temps:", error);
    } finally {
      setLoading(false);
    }
  };

  const handleMassDelete = async () => {
    if (massDeleteConfirm !== "OUI") {
      alert("Veuillez taper OUI pour confirmer la suppression.");
      return;
    }
    if (!massDeleteDate) return;
    
    setIsMassActionPending(true);
    try {
      let res = await massDeleteLessons(massDeleteDate);
      if (!res.success && res.needsConfirm) {
        const go = confirm(
          `Attention : ${res.withRollCall} cours concerné(s) ont déjà un appel enregistré (absences, retards, justifications).\n\n` +
          `Les supprimer effacera définitivement ces données d'appel. Continuer ?`
        );
        if (!go) return;
        res = await massDeleteLessons(massDeleteDate, true);
      }
      if (res.success) {
        alert(`${res.count} cours supprimés avec succès.`);
        setShowMassActions(false);
        setMassDeleteConfirm('');
        fetchLessons(currentDate);
      }
    } catch (err: any) {
      alert("Erreur lors de la suppression : " + err.message);
    } finally {
      setIsMassActionPending(false);
    }
  };

  const handleMassDuplicate = async () => {
    if (!massDupStart || !massDupEnd) {
      alert("Veuillez sélectionner une date de début et de fin pour la période source.");
      return;
    }
    setIsMassActionPending(true);
    try {
      const filters = {
        classId: massDupClass || undefined,
        teacherId: massDupTeacher || undefined,
        roomId: massDupRoom || undefined,
      };
      const res = await massDuplicateLessons(
        massDupStart, 
        massDupEnd, 
        filters, 
        massDupOccurrences, 
        massDupInterval
      );
      if (res.success) {
        alert(`${res.duplicatedLessons} itérations de cours générées avec succès.`);
        setShowMassActions(false);
        fetchLessons(currentDate);
      }
    } catch (err: any) {
      alert("Erreur lors de la duplication : " + err.message);
    } finally {
      setIsMassActionPending(false);
    }
  };

  useEffect(() => {
    fetchLessons(currentDate);
  }, [currentDate]);

  // Conflict Checking logic
  const checkConflicts = (
    start: Date, 
    end: Date, 
    teacherId: string, 
    classId: string, 
    roomId: string, 
    excludeEventId?: string, 
    ignoreHoliday = false,
    groupId?: string | null,
    subjectId?: string | null
  ) => {
    // Check holidays
    if (!ignoreHoliday) {
      const isHoliday = holidays.some(h => isSameDay(typeof h.date === 'string' ? parseISO(h.date) : new Date(h.date), start));
      if (isHoliday) return "Impossible de planifier un cours un jour férié.";
    }

    // Check lunch break (12:00 - 13:00)
    const lunchStart = setMinutes(setHours(new Date(start), 12), 0);
    const lunchEnd = setMinutes(setHours(new Date(start), 13), 0);
    if (start < lunchEnd && end > lunchStart) return "Conflit avec la pause déjeuner (12h-13h).";

    for (const event of events) {
      if (excludeEventId && event.id === excludeEventId) continue;
      
      const eventStart = parseISO(event.start);
      const eventEnd = parseISO(event.end);
      
      const overlaps = (start < eventEnd && end > eventStart);
      
      if (overlaps) {
        // Ignorer les conflits prof/salle si les deux cours appartiennent au même groupe
        // OU si on a la même matière et le même professeur (regroupement en cours)
        const isSameGroup = groupId && event.extendedProps.groupId === groupId;
        const isGroupingSameSubject = groupId && event.extendedProps.teacherId === teacherId && event.extendedProps.subjectId === subjectId;

        if (isSameGroup || isGroupingSameSubject) {
          if (event.extendedProps.classId === classId) {
            return `La classe a déjà cours à cet horaire.`;
          }
          continue;
        }

        if (event.extendedProps.teacherId === teacherId) return `Le professeur est déjà pris à cet horaire.`;
        if (event.extendedProps.classId === classId) return `La classe a déjà cours à cet horaire.`;
        if (roomId && event.extendedProps.roomId === roomId) return `La salle est déjà occupée à cet horaire.`;
      }
    }
    return null; // No conflict
  };

  const getGroupableEvent = (start: Date, end: Date, teacherId: string, subjectId: string, excludeGroupId?: string | null) => {
    return events.find(event => {
      const eStart = parseISO(event.start);
      const eEnd = parseISO(event.end);
      const overlaps = (start < eEnd && end > eStart);
      return overlaps && 
             event.extendedProps.teacherId === teacherId && 
             event.extendedProps.subjectId === subjectId &&
             (!excludeGroupId || event.extendedProps.groupId !== excludeGroupId);
    });
  };

  const handleEventReceive = async (info: any) => {
    const { event } = info;
    const start = event.start;
    const end = event.end;
    const props = event.extendedProps;

    const occurrences = config.periodicity === "none" ? 1 : config.occurrences;

    // 1. Détection de cours "groupable" au premier créneau
    const firstGroupableEvent = getGroupableEvent(start, end, props.teacherId, props.subjectId);
    let shouldGroup = false;

    if (firstGroupableEvent) {
      if (confirm(`Ce professeur donne déjà cours à une autre classe sur la même matière à ce créneau. Voulez-vous regrouper les classes ?`)) {
        shouldGroup = true;
      } else {
        info.revert();
        return;
      }
    }

    setLoading(true);
    try {
      const intervalWeeks = config.periodicity === "weekly" ? 1 : (config.periodicity === "1/4" ? 4 : 1);
      const recurrenceId = occurrences > 1 ? `rec_${crypto.randomUUID()}` : null;

      // Récupérer à l'avance les cours du prof pour la période concernée afin de pouvoir 
      // détecter les cours groupables sur les semaines futures de la récurrence.
      let existingLessons: any[] = [];
      if (shouldGroup) {
        const maxWeeks = occurrences * intervalWeeks + 4;
        const maxEndDate = new Date(start);
        maxEndDate.setDate(start.getDate() + (maxWeeks * 7));
        
        try {
          const fetched = await getLessonsForTimeframe(props.teacherId, start.toISOString(), maxEndDate.toISOString());
          if (Array.isArray(fetched)) {
            existingLessons = fetched;
          }
        } catch (e) {
          console.error("Erreur récupération cours prof:", e);
        }
      }

      const creations = [];
      const updates = [];
      let weeksAdded = 0;
      let createdCount = 0;

      while (createdCount < occurrences) {
        const nextStart = new Date(start);
        nextStart.setDate(start.getDate() + (weeksAdded * intervalWeeks * 7));
        const nextEnd = new Date(end);
        nextEnd.setDate(end.getDate() + (weeksAdded * intervalWeeks * 7));

        if (occurrences > 1) {
           const isHoliday = holidays.some(h => isSameDay(typeof h.date === 'string' ? parseISO(h.date) : new Date(h.date), nextStart));
           if (isHoliday) {
               weeksAdded++;
               continue;
           }
        }

        // Trouver si un cours existant doit être groupé à cette date
        let occurrenceGroupId: string | null = null;
        if (shouldGroup) {
          const match = existingLessons.find(el => {
            const elStart = new Date(el.startTime);
            const elEnd = new Date(el.endTime);
            const overlaps = (nextStart < elEnd && nextEnd > elStart);
            return overlaps && el.subjectId === props.subjectId;
          });
          
          if (match) {
            occurrenceGroupId = match.groupId || crypto.randomUUID();
            if (match.groupId !== occurrenceGroupId) {
              updates.push({
                id: match.id,
                groupId: occurrenceGroupId
              });
            }
          }
        }

        const conflictError = checkConflicts(
          nextStart,
          nextEnd,
          props.teacherId,
          props.classId,
          props.roomId,
          undefined,
          occurrences > 1,
          occurrenceGroupId,
          props.subjectId
        );

        if (conflictError) {
          info.revert();
          setErrorMsg(`Conflit à l'occurrence ${createdCount + 1} (${format(nextStart, 'dd/MM')}): ${conflictError}`);
          setTimeout(() => setErrorMsg(""), 5000);
          setLoading(false);
          return;
        }

        creations.push({
          startTime: nextStart.toISOString(),
          endTime: nextEnd.toISOString(),
          subjectId: props.subjectId,
          teacherId: props.teacherId,
          classId: props.classId,
          roomId: props.roomId || null,
          isFreeLesson: props.isFreeLesson || false,
          customSubject: props.customSubject || null,
          customTeacher: props.customTeacher || null,
          recurrenceId: recurrenceId,
          groupId: occurrenceGroupId
        });

        createdCount++;
        weeksAdded++;
      }

      // 1. Mettre à jour les groupId existants
      if (updates.length > 0) {
        await Promise.all(updates.map(payload => 
          fetch("/api/lessons", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          })
        ));
      }

      // 2. Créer les nouveaux cours
      await Promise.all(creations.map(payload => 
        fetch("/api/lessons", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        })
      ));
      
      fetchLessons(currentDate);
      info.revert();
    } catch (err) {
      info.revert();
      setErrorMsg("Erreur réseau");
    } finally {
      setLoading(false);
    }
  };

  const handleEventChange = async (info: any) => {
    const { event, revert } = info;
    const start = event.start;
    const end = event.end;
    const props = event.extendedProps;

    // Détection de cours "groupable" pour le déplacement
    const groupableEvent = getGroupableEvent(start, end, props.teacherId, props.subjectId, props.groupId);
    if (groupableEvent && groupableEvent.id !== event.id) {
      if (confirm(`Ce professeur donne déjà cours à une autre classe sur la même matière à ce créneau. Voulez-vous regrouper les classes ?`)) {
        setLoading(true);
        try {
          const groupId = groupableEvent.extendedProps.groupId || crypto.randomUUID();
          
          // Mettre à jour l'événement existant avec le groupId s'il n'en avait pas
          if (!groupableEvent.extendedProps.groupId) {
             await fetch("/api/lessons", {
                 method: "PUT",
                 headers: { "Content-Type": "application/json" },
                 body: JSON.stringify({ id: groupableEvent.id, groupId: groupId })
             });
          }
          
          // Mettre à jour l'événement déplacé avec le groupId et les horaires exacts du cours groupable
          const targetStart = parseISO(groupableEvent.start);
          const targetEnd = parseISO(groupableEvent.end);
          
          const res = await fetch("/api/lessons", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id: event.id,
              startTime: targetStart.toISOString(),
              endTime: targetEnd.toISOString(),
              groupId: groupId
            })
          });
          
          if (res.ok) {
            fetchLessons(currentDate);
            return;
          } else {
            const errorData = await res.json().catch(() => ({}));
            revert();
            setErrorMsg(errorData.error || "Erreur lors du regroupement.");
            setTimeout(() => setErrorMsg(""), 5000);
            return;
          }
        } catch (err) {
          revert();
          setErrorMsg("Erreur réseau lors du regroupement.");
          setTimeout(() => setErrorMsg(""), 5000);
          return;
        } finally {
          setLoading(false);
        }
      }
    }

    // Sinon, comportement standard (en passant le groupId pour ignorer les faux conflits)
    const conflictError = checkConflicts(start, end, props.teacherId, props.classId, props.roomId, event.id, false, props.groupId, props.subjectId);
    
    if (conflictError) {
      revert();
      setErrorMsg(conflictError);
      setTimeout(() => setErrorMsg(""), 5000);
      return;
    }

    setLoading(true);
    try {
      const hasGroupOverlap = props.groupId ? events.some(e => 
        e.id !== event.id &&
        e.extendedProps.groupId === props.groupId &&
        (start < parseISO(e.end) && end > parseISO(e.start))
      ) : false;

      const targetGroupId = hasGroupOverlap ? props.groupId : null;

      const payload = {
        id: event.id,
        startTime: start.toISOString(),
        endTime: end.toISOString(),
        groupId: targetGroupId
      };

      const res = await fetch("/api/lessons", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        revert();
        setErrorMsg(errorData.error || "Erreur lors de la modification.");
        setTimeout(() => setErrorMsg(""), 5000);
      } else {
        fetchLessons(currentDate);
      }
    } catch (err) {
      revert();
      setErrorMsg("Erreur réseau");
      setTimeout(() => setErrorMsg(""), 5000);
    } finally {
      setLoading(false);
    }
  };

  const handleEventClick = (info: any) => {
    const { event } = info;
    const props = event.extendedProps;
    setSelectedEvent(event);
    setEventFormData({
      isCancelled: props.isCancelled || false,
      substituteId: props.substituteId || "",
      subjectId: props.subjectId || "",
      roomId: props.roomId || "",
      updateSeries: false,
      updateGroup: false
    });
  };

  const handleUpdateEventDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEvent) return;
    setLoading(true);
    try {
      const payload = {
        id: selectedEvent.id,
        isCancelled: eventFormData.isCancelled,
        substituteId: eventFormData.substituteId || null,
        subjectId: eventFormData.subjectId || null,
        roomId: eventFormData.roomId || null,
        updateSeries: eventFormData.updateSeries,
        updateGroup: eventFormData.updateGroup
      };

      const res = await fetch("/api/lessons", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      
      if (res.ok) {
        setSelectedEvent(null);
        fetchLessons(currentDate);
      } else {
        alert("Erreur lors de la modification.");
      }
    } catch (err) {
      alert("Erreur réseau");
    } finally {
      setLoading(false);
    }
  };

  const handleUngroupEvent = async () => {
    if (!selectedEvent) return;
    setLoading(true);
    try {
        const res = await fetch("/api/lessons", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: selectedEvent.id, groupId: null })
        });
        if (res.ok) {
            setSelectedEvent(null);
            fetchLessons(currentDate);
        }
    } catch (err) {
        alert("Erreur lors du dégroupage.");
    } finally {
        setLoading(false);
    }
  };

  const handleDeleteSelectedEvent = async () => {
    if (!selectedEvent) return;
    
    let deleteSeries = false;
    let deleteGroup = false;
    
    if (selectedEvent.extendedProps.recurrenceId) {
      const choice = confirm("Voulez-vous supprimer TOUS les cours de cette série récurrente ?\n\nOK = Supprimer toute la série\nAnnuler = Supprimer uniquement ce cours (ou annuler la suppression)");
      if (choice) {
        deleteSeries = true;
      } else {
        if (!confirm("Voulez-vous vraiment supprimer uniquement ce cours ?")) {
          return;
        }
      }
    } else if (selectedEvent.extendedProps.groupId) {
      const choice = confirm("Voulez-vous supprimer ce cours pour TOUTES les classes de ce groupe ?\n\nOK = Supprimer pour tout le groupe\nAnnuler = Supprimer uniquement pour cette classe (ou annuler la suppression)");
      if (choice) {
        deleteGroup = true;
      } else {
        if (!confirm("Voulez-vous vraiment supprimer uniquement ce cours ?")) {
          return;
        }
      }
    } else {
      if (!confirm("Voulez-vous vraiment supprimer ce cours ?")) return;
    }

    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('id', selectedEvent.id);
      if (deleteSeries) params.set('deleteSeries', 'true');
      if (deleteGroup) params.set('deleteGroup', 'true');

      let res = await fetch(`/api/lessons?${params.toString()}`, { method: 'DELETE' });
      if (res.status === 409) {
        const info = await res.json().catch(() => ({}));
        const go = confirm(
          `Attention : ${info.withRollCall ?? "certains"} cours concerné(s) ont déjà un appel enregistré (absences, retards, justifications).\n\n` +
          `Les supprimer effacera définitivement ces données d'appel. Continuer ?`
        );
        if (!go) return;
        params.set('force', 'true');
        res = await fetch(`/api/lessons?${params.toString()}`, { method: 'DELETE' });
      }
      if (res.ok) {
        fetchLessons(currentDate);
        setSelectedEvent(null);
      } else {
        alert("Erreur lors de la suppression.");
      }
    } catch (err) {
      alert("Erreur de suppression");
    } finally {
      setLoading(false);
    }
  };

  // Filter events based on selected view
  const visibleEvents = events.filter(e => {
    // Background events (lunch, holidays) are always visible
    if (e.extendedProps?.type === 'break' || e.extendedProps?.type === 'holiday' || e.extendedProps?.type === 'holiday-label') return true;
    
    if (!viewFilter.id) return true;
    if (viewFilter.type === 'class') return e.extendedProps.classId === viewFilter.id;
    if (viewFilter.type === 'teacher') return e.extendedProps.teacherId === viewFilter.id || e.extendedProps.substituteId === viewFilter.id;
    if (viewFilter.type === 'room') return e.extendedProps.roomId === viewFilter.id;
    return true;
  });

  // Calculate Stats
  const calculateStats = () => {
    const stats: any = { teachers: {}, classes: {} };
    
    // 1. Calculer les heures par classe (somme simple)
    events.forEach(e => {
      // Pauses, vacances et cours annulés ne comptent pas dans le récapitulatif des heures
      if (e.extendedProps?.type === 'break' || e.extendedProps?.type === 'holiday' || e.extendedProps?.type === 'holiday-label' || e.extendedProps?.isCancelled) return;
      
      const start = typeof e.start === 'string' ? parseISO(e.start) : new Date(e.start);
      const end = typeof e.end === 'string' ? parseISO(e.end) : new Date(e.end);
      const durationHours = (end.getTime() - start.getTime()) / (1000 * 60 * 60);

      const cName = e.extendedProps?.class;
      if (cName) {
        if (!stats.classes[cName]) stats.classes[cName] = 0;
        stats.classes[cName] += durationHours;
      }
    });

    // 2. Calculer les heures par professeur (fusion des créneaux chevauchants / simultanés)
    const teacherIntervals: { [key: string]: { start: number; end: number }[] } = {};
    
    events.forEach(e => {
      // Pauses, vacances et cours annulés ne comptent pas dans le récapitulatif des heures
      if (e.extendedProps?.type === 'break' || e.extendedProps?.type === 'holiday' || e.extendedProps?.type === 'holiday-label' || e.extendedProps?.isCancelled) return;
      
      // Un cours remplacé est compté au remplaçant, jamais au titulaire
      const tName = e.extendedProps?.substituteId
        ? e.extendedProps?.substitute
        : e.extendedProps?.teacher;
      if (!tName) return;

      const start = typeof e.start === 'string' ? parseISO(e.start).getTime() : new Date(e.start).getTime();
      const end = typeof e.end === 'string' ? parseISO(e.end).getTime() : new Date(e.end).getTime();

      if (!teacherIntervals[tName]) {
        teacherIntervals[tName] = [];
      }
      teacherIntervals[tName].push({ start, end });
    });

    for (const tName in teacherIntervals) {
      const intervals = teacherIntervals[tName];
      if (intervals.length === 0) {
        stats.teachers[tName] = 0;
        continue;
      }

      // Trier par heure de début
      intervals.sort((a, b) => a.start - b.start);

      // Fusionner les créneaux chevauchants
      const merged: { start: number; end: number }[] = [intervals[0]];
      for (let i = 1; i < intervals.length; i++) {
        const current = intervals[i];
        const last = merged[merged.length - 1];

        if (current.start < last.end) {
          // Chevauchement -> fusionner en étendant l'heure de fin si nécessaire
          last.end = Math.max(last.end, current.end);
        } else {
          // Pas de chevauchement
          merged.push(current);
        }
      }

      // Convertir en heures totales
      const totalMs = merged.reduce((acc, curr) => acc + (curr.end - curr.start), 0);
      stats.teachers[tName] = totalMs / (1000 * 60 * 60);
    }

    return stats;
  };
  const stats = calculateStats();

  const isConfigComplete = config.classId && (config.isFree ? (config.customSubject && config.customTeacher) : (config.teacherId && config.subjectId));

  return (
    <div className="h-[820px] flex flex-col lg:flex-row gap-4 items-stretch min-h-0 font-sans text-slate-900">
      
      {/* LEFT COLUMN: Config & Draggable (4 cols equivalent) */}
      <div className="w-full lg:w-64 shrink-0 bg-white border border-slate-200 rounded-2xl shadow-sm flex flex-col min-h-0 overflow-hidden">
        <div className="p-4 border-b border-slate-100 bg-slate-50 shrink-0">
          <h2 className="text-[10px] font-black text-slate-900 uppercase tracking-widest">1. Configuration</h2>
          <p className="text-[9px] text-slate-400 font-bold uppercase tracking-tighter mt-0.5">Préparation du cours</p>
        </div>
        <div className="p-4 space-y-3 overflow-y-auto flex-1 custom-scrollbar">
          <div>
            <label className="block text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Classe *</label>
            <select className="w-full text-xs rounded-xl border-slate-200 py-1.5 focus:ring-blue-500/20" value={config.classId} onChange={e => setConfig({...config, classId: e.target.value})}>
              <option value="">-- Choisir --</option>
              {classes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Professeur *</label>
            <select className="w-full text-xs rounded-xl border-slate-200 py-1.5 focus:ring-blue-500/20" value={config.teacherId} onChange={e => {
              // Reset subject when teacher changes
              setConfig({...config, teacherId: e.target.value, subjectId: ""});
            }}>
              <option value="">-- Choisir --</option>
              {teachers.map(t => <option key={t.id} value={t.id}>{t.lastName} {t.firstName}</option>)}
            </select>
          </div>
          <div className="space-y-3">
              <label className="flex items-center gap-2 text-[9px] font-black text-slate-900 uppercase cursor-pointer">
                 <input type="checkbox" checked={config.isFree} onChange={e => setConfig({...config, isFree: e.target.checked})} />
                 Cycle Libre
              </label>
          </div>
          {config.isFree ? (
            <>
              <div>
                <label className="block text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Sujet libre *</label>
                <input 
                  type="text" 
                  className="w-full text-xs rounded-xl border-slate-200 py-1.5 focus:ring-blue-500/20" 
                  placeholder="Ex: Conférence IA"
                  value={config.customSubject} 
                  onChange={e => setConfig({...config, customSubject: e.target.value})}
                />
              </div>
              <div>
                <label className="block text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Intervenant *</label>
                <input 
                  type="text" 
                  className="w-full text-xs rounded-xl border-slate-200 py-1.5 focus:ring-blue-500/20" 
                  placeholder="Ex: Jean Dupont"
                  value={config.customTeacher} 
                  onChange={e => setConfig({...config, customTeacher: e.target.value})}
                />
              </div>
            </>
          ) : (
            <div>
              <label className="block text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Matière *</label>
              <select className="w-full text-xs rounded-xl border-slate-200 py-1.5 focus:ring-blue-500/20" value={config.subjectId} onChange={e => setConfig({...config, subjectId: e.target.value})}>
                <option value="">-- Choisir --</option>
                {selectedTeacher ? selectedTeacher.subjects.map(s => <option key={s.id} value={s.id}>{s.name}</option>) : subjects.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              {selectedTeacher && selectedTeacher.subjects.length === 0 && (
                <p className="text-[8px] font-bold text-orange-600 mt-1 uppercase">Aucune matière assignée.</p>
              )}
            </div>
          )}
          <div>
            <label className="block text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Salle</label>
            <select className="w-full text-xs rounded-xl border-slate-200 py-1.5 focus:ring-blue-500/20" value={config.roomId} onChange={e => setConfig({...config, roomId: e.target.value})}>
              <option value="">-- Aucune --</option>
              {rooms.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
               <label className="block text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Durée</label>
               <select className="w-full text-xs rounded-xl border-slate-200 py-1.5 focus:ring-blue-500/20" value={config.duration} onChange={e => setConfig({...config, duration: e.target.value})}>
                 <option value="01:00">1h</option>
                 <option value="01:30">1h30</option>
                 <option value="02:00">2h</option>
                 <option value="03:00">3h</option>
                 <option value="04:00">4h</option>
               </select>
            </div>
            <div>
               <label className="block text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Rythme</label>
               <select className="w-full text-xs rounded-xl border-slate-200 py-1.5 focus:ring-blue-500/20" value={config.periodicity} onChange={e => setConfig({...config, periodicity: e.target.value})}>
                 <option value="none">Une fois</option>
                 <option value="weekly">Hebdo</option>
                 <option value="1/4">1/4 sem.</option>
               </select>
            </div>
          </div>
          {config.periodicity !== "none" && (
            <div>
              <label className="block text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Occurrences</label>
              <input 
                type="number" 
                min="1" 
                max="52"
                className="w-full text-xs rounded-xl border-slate-200 py-1.5 focus:ring-blue-500/20" 
                value={config.occurrences} 
                onChange={e => setConfig({...config, occurrences: parseInt(e.target.value) || 1})}
              />
            </div>
          )}

          <div className="pt-4 border-t border-slate-100" id="external-events">
            <h3 className="text-[9px] font-black text-slate-900 uppercase tracking-widest mb-3">2. Glisser & Déposer</h3>
            {isConfigComplete ? (
              <div 
                className="fc-event cursor-grab active:cursor-grabbing p-3 rounded-xl bg-blue-600 text-white shadow-lg shadow-blue-500/20 hover:bg-blue-700 transition transform hover:-translate-y-0.5"
                data-duration={config.duration}
                data-props={JSON.stringify({
                  teacherId: config.isFree ? null : config.teacherId,
                  subjectId: config.isFree ? null : config.subjectId,
                  classId: config.classId,
                  roomId: config.roomId,
                  teacher: config.isFree ? (config.customTeacher || "Intervenant") : `${(selectedTeacher?.lastName || '').toUpperCase()} ${selectedTeacher?.firstName || ''}`,
                  subject: config.isFree ? (config.customSubject || "Cours libre") : selectedSubject?.name,
                  class: selectedClass?.name,
                  room: selectedRoom?.name,
                  isFreeLesson: config.isFree,
                  customSubject: config.isFree ? config.customSubject : null,
                  customTeacher: config.isFree ? config.customTeacher : null
                })}
              >
                <div className="font-black text-xs uppercase truncate">{config.isFree ? (config.customSubject || "Cours libre") : selectedSubject?.name}</div>
                <div className="text-[9px] font-bold text-blue-100 mt-1 uppercase tracking-tighter">
                    {config.isFree ? (config.customTeacher || "Intervenant") : selectedTeacher?.lastName} • {selectedClass?.name}
                </div>
                {selectedRoom && <div className="text-[8px] font-black bg-blue-800/50 inline-block px-1.5 py-0.5 rounded-md mt-1 uppercase tracking-widest">{selectedRoom.name}</div>}
              </div>
            ) : (
              <div className="p-4 rounded-xl border border-dashed border-slate-200 bg-slate-50 text-slate-400 text-[9px] font-bold uppercase tracking-widest text-center leading-relaxed">
                Remplissez les champs requis (*) pour activer.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* MIDDLE COLUMN: Calendar */}
      <div className="flex-1 bg-white border border-slate-200 rounded-2xl shadow-sm flex flex-col min-h-0 overflow-hidden relative">
        {loading && (
          <div className="absolute inset-0 z-10 bg-white/50 backdrop-blur-sm flex items-center justify-center">
            <span className="px-4 py-2 bg-slate-900 text-white rounded-xl shadow-xl font-black text-[10px] uppercase tracking-widest animate-pulse">Sync...</span>
          </div>
        )}
        {errorMsg && (
          <div className="absolute top-4 left-1/2 transform -translate-x-1/2 z-20 bg-red-600 text-white px-4 py-2 rounded-xl shadow-xl text-[10px] font-black uppercase tracking-widest animate-in slide-in-from-top duration-300">
            {errorMsg}
          </div>
        )}
        
        <div className="px-4 py-3 border-b border-slate-100 bg-slate-50 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-black text-slate-900 uppercase tracking-widest">Affichage :</span>
            <div className="flex gap-1">
               <select 
                 className="text-[10px] font-black uppercase tracking-widest rounded-xl border-slate-200 py-1.5 focus:ring-blue-500/20 bg-white"
                 value={viewFilter.type}
                 onChange={(e) => setViewFilter({ type: e.target.value, id: "" })}
               >
                 <option value="class">Classe</option>
                 <option value="teacher">Prof</option>
                 <option value="room">Salle</option>
                 <option value="all">Tout</option>
               </select>
  
               {viewFilter.type === 'class' && (
                 <select className="text-[10px] font-black uppercase tracking-widest rounded-xl border-slate-200 py-1.5 focus:ring-blue-500/20 bg-white" value={viewFilter.id} onChange={e => setViewFilter({...viewFilter, id: e.target.value})}>
                   <option value="">Choisir...</option>
                   {classes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                 </select>
               )}
               {viewFilter.type === 'teacher' && (
                 <select className="text-[10px] font-black uppercase tracking-widest rounded-xl border-slate-200 py-1.5 focus:ring-blue-500/20 bg-white" value={viewFilter.id} onChange={e => setViewFilter({...viewFilter, id: e.target.value})}>
                   <option value="">Choisir...</option>
                   {teachers.map(t => <option key={t.id} value={t.id}>{t.lastName}</option>)}
                 </select>
               )}
               {viewFilter.type === 'room' && (
                 <select className="text-[10px] font-black uppercase tracking-widest rounded-xl border-slate-200 py-1.5 focus:ring-blue-500/20 bg-white" value={viewFilter.id} onChange={e => setViewFilter({...viewFilter, id: e.target.value})}>
                   <option value="">Choisir...</option>
                   {rooms.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
                 </select>
               )}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-black text-slate-900 uppercase tracking-widest">Aller à la date :</span>
              <input 
                type="date"
                className="text-[10px] font-black uppercase tracking-widest rounded-xl border-slate-200 py-1 px-2 focus:ring-blue-500/20 bg-white border"
                value={format(currentDate, 'yyyy-MM-dd')}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val) {
                    const date = parseISO(val);
                    setCurrentDate(date);
                    const calendarApi = calendarRef.current?.getApi();
                    if (calendarApi) {
                      calendarApi.gotoDate(date);
                    }
                  }
                }}
              />
            </div>
            <button 
              onClick={handleExportPDF}
              disabled={isGeneratingPdf}
              className="text-[10px] font-black uppercase tracking-widest px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl shadow transition flex items-center gap-1.5 disabled:opacity-50"
            >
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2.5} stroke="currentColor" className="w-3.5 h-3.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
              </svg>
              {isGeneratingPdf ? "PDF..." : "Exporter PDF"}
            </button>
          </div>
        </div>

        <div ref={calendarContainerRef} className="flex-1 p-2 overflow-hidden min-h-0" id="calendar-container">
          <FullCalendar
            ref={calendarRef}
            plugins={[timeGridPlugin, interactionPlugin]}
            initialView="timeGridWeek"
            locales={[frLocale]}
            locale="fr"
            headerToolbar={{
              left: 'prev,next today',
              center: 'title',
              right: ''
            }}
            allDaySlot={false}
            slotMinTime="08:00:00"
            slotMaxTime="20:00:00"
            hiddenDays={[0, 6]} // Hide Sunday (0) and Saturday (6)
            height="100%"
            editable={true} // Allow drag to move, resize
            droppable={true} // Allow dropping external events
            events={visibleEvents}
            datesSet={(arg) => {
              if (currentDate.getTime() !== arg.view.currentStart.getTime()) {
                setCurrentDate(arg.view.currentStart);
              }
            }}
            eventReceive={handleEventReceive}
            eventDrop={handleEventChange}
            eventResize={handleEventChange}
            eventClick={handleEventClick}
            eventContent={(arg) => {
              const { extendedProps } = arg.event;
              
              if (extendedProps?.type === 'holiday' || extendedProps?.type === 'break') {
                return null;
              }

              if (extendedProps?.type === 'holiday-label') {
                return (
                  <div className="flex items-center justify-center h-full text-lg font-black opacity-20 rotate-12 pointer-events-none uppercase tracking-widest text-red-600">
                    {arg.event.title}
                  </div>
                );
              }

              const isCancelled = extendedProps?.isCancelled;
              const hasSubstitute = !!extendedProps?.substituteId;

              // If viewing by class, show teacher. If viewing by teacher, show class.
              let subtitle = extendedProps?.teacher;
              if (viewFilter.type === 'teacher') subtitle = extendedProps?.class;
              
              return (
                <div className={`flex flex-col text-[10px] leading-tight p-1 overflow-hidden w-full h-full text-white ${isCancelled ? 'opacity-60' : ''}`}>
                  <div className="flex items-center gap-1 flex-wrap mb-0.5">
                    <span className={`font-black truncate ${isCancelled ? 'line-through' : ''}`}>
                      {arg.event.title}
                    </span>
                    {isCancelled && (
                      <span className="bg-white text-red-700 text-[7px] px-1 rounded font-black uppercase tracking-tighter shadow-sm">Off</span>
                    )}
                    {hasSubstitute && !isCancelled && (
                      <span className="bg-white text-amber-700 text-[7px] px-1 rounded font-black uppercase tracking-tighter shadow-sm">Sub</span>
                    )}
                  </div>
                  <span className={`truncate text-[9px] font-bold opacity-90 ${isCancelled ? 'line-through' : ''}`}>{subtitle}</span>
                  {hasSubstitute && !isCancelled && (
                    <span className="truncate font-black text-amber-200 text-[8px] uppercase tracking-tighter">Par: {extendedProps.substitute}</span>
                  )}
                  {extendedProps?.room && !isCancelled && <span className="truncate text-[8px] font-black uppercase tracking-widest opacity-70 mt-auto">{extendedProps.room}</span>}
                </div>
              );
            }}
          />
        </div>
      </div>

      {/* RIGHT COLUMN: Stats */}
      <div className="w-80 flex flex-col gap-4 bg-slate-50 border-l border-slate-200 overflow-hidden">
        <div className="p-5 bg-white border-b border-slate-100 shrink-0">
          <button 
            onClick={() => setShowMassActions(true)}
            className="w-full bg-slate-900 text-white rounded-2xl py-3 text-[10px] font-black uppercase tracking-widest hover:bg-slate-800 transition shadow-lg shadow-slate-900/20 flex items-center justify-center gap-2"
          >
            ⚡ Actions en masse
          </button>
        </div>
        
        <div className="p-5 flex-1 overflow-y-auto custom-scrollbar space-y-6">
          <div>
            <h3 className="text-[9px] font-black text-slate-400 uppercase tracking-[0.2em] mb-4">Par Classe</h3>
            <ul className="space-y-2">
              {Object.entries(stats.classes).sort((a: any, b: any) => b[1] - a[1]).map(([name, hours]: any) => (
                <li key={name} className="flex justify-between items-center text-[11px] font-bold">
                  <span className="text-slate-600 truncate pr-2 uppercase">{name}</span>
                  <span className="font-black text-slate-900 bg-slate-100 px-1.5 py-0.5 rounded-md text-[10px] tabular-nums">{hours}h</span>
                </li>
              ))}
            </ul>
          </div>
          
          <div className="border-t border-slate-100 pt-4">
            <h3 className="text-[9px] font-black text-slate-400 uppercase tracking-[0.2em] mb-4">Par Prof</h3>
            <ul className="space-y-2">
              {Object.entries(stats.teachers).sort((a: any, b: any) => b[1] - a[1]).map(([name, hours]: any) => (
                <li key={name} className="flex justify-between items-center text-[11px] font-bold">
                  <span className="text-slate-600 truncate pr-2 uppercase">{name}</span>
                  <span className="font-black text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded-md text-[10px] tabular-nums">{hours}h</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      {/* Event Details Modal */}
      {selectedEvent && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-sm overflow-hidden border border-white/20 animate-in zoom-in-95 duration-200">
            <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
              <h2 className="text-xs font-black text-slate-900 uppercase tracking-widest">Détails du cours</h2>
              <button onClick={() => setSelectedEvent(null)} className="h-7 w-7 flex items-center justify-center bg-white border border-slate-200 rounded-full text-slate-400 hover:text-slate-600 transition shadow-sm">&times;</button>
            </div>
            
            <div className="p-6">
              <div className="mb-6 pb-4 border-b border-slate-100">
                <div className="font-black text-lg text-slate-900 leading-tight">{selectedEvent.extendedProps.subject}</div>
                <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-2">{selectedEvent.extendedProps.teacher} • {selectedEvent.extendedProps.class}</div>
                <div className="text-[10px] font-black text-blue-600 mt-1 uppercase tracking-widest">{format(selectedEvent.start, 'dd/MM HH:mm')} - {format(selectedEvent.end, 'HH:mm')}</div>
              </div>

              <form onSubmit={handleUpdateEventDetails} className="space-y-4">
                <label className="flex items-center gap-3 p-3 rounded-2xl border border-slate-100 cursor-pointer hover:bg-slate-50 transition group">
                  <input 
                    type="checkbox" 
                    className="h-4 w-4 rounded-lg border-slate-300 text-red-600 focus:ring-red-500"
                    checked={eventFormData.isCancelled}
                    onChange={(e) => setEventFormData({...eventFormData, isCancelled: e.target.checked})}
                  />
                  <div>
                    <div className="text-[11px] font-black text-slate-900 uppercase tracking-tight">Annuler le cours</div>
                    <div className="text-[9px] font-bold text-slate-400 uppercase tracking-tighter">S'affiche en rouge pour les élèves</div>
                  </div>
                </label>

                {!eventFormData.isCancelled && (
                  <>
                  <div>
                    <label className="block text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Matière</label>
                    <select 
                      className="w-full text-xs rounded-xl border-slate-200 py-2 focus:ring-blue-500/20"
                      value={eventFormData.subjectId}
                      onChange={(e) => setEventFormData({...eventFormData, subjectId: e.target.value})}
                    >
                      {subjects.map(s => (
                        <option key={s.id} value={s.id}>{s.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Salle</label>
                    <select 
                      className="w-full text-xs rounded-xl border-slate-200 py-2 focus:ring-blue-500/20"
                      value={eventFormData.roomId}
                      onChange={(e) => setEventFormData({...eventFormData, roomId: e.target.value})}
                    >
                      <option value="">-- Aucune --</option>
                      {rooms.map(r => (
                        <option key={r.id} value={r.id}>{r.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Remplaçant</label>
                    <select 
                      className="w-full text-xs rounded-xl border-slate-200 py-2 focus:ring-blue-500/20"
                      value={eventFormData.substituteId}
                      onChange={(e) => setEventFormData({...eventFormData, substituteId: e.target.value})}
                    >
                      <option value="">-- Aucun --</option>
                      {teachers.filter(t => t.id !== selectedEvent.extendedProps.teacherId).map(t => (
                        <option key={t.id} value={t.id}>{t.lastName} {t.firstName}</option>
                      ))}
                    </select>
                  </div>
                  </>
                )}

                {selectedEvent.extendedProps.recurrenceId && (
                  <label className="flex items-center gap-3 p-3 rounded-2xl border border-slate-100 cursor-pointer hover:bg-slate-50 transition group">
                    <input 
                      type="checkbox" 
                      className="h-4 w-4 rounded-lg border-slate-300 text-blue-600 focus:ring-blue-500"
                      checked={eventFormData.updateSeries}
                      onChange={(e) => setEventFormData({...eventFormData, updateSeries: e.target.checked})}
                    />
                    <div>
                      <div className="text-[11px] font-black text-slate-900 uppercase tracking-tight">Mise à jour en série</div>
                      <div className="text-[9px] font-bold text-slate-400 uppercase tracking-tighter">Appliquer à toutes les occurrences de cette série</div>
                    </div>
                  </label>
                )}

                {selectedEvent.extendedProps.groupId && (
                  <label className="flex items-center gap-3 p-3 rounded-2xl border border-slate-100 cursor-pointer hover:bg-slate-50 transition group">
                    <input 
                      type="checkbox" 
                      className="h-4 w-4 rounded-lg border-slate-300 text-blue-600 focus:ring-blue-500"
                      checked={eventFormData.updateGroup}
                      onChange={(e) => setEventFormData({...eventFormData, updateGroup: e.target.checked})}
                    />
                    <div>
                      <div className="text-[11px] font-black text-slate-900 uppercase tracking-tight">Mise à jour du groupe</div>
                      <div className="text-[9px] font-bold text-slate-400 uppercase tracking-tighter">Appliquer à toutes les classes de ce groupe</div>
                    </div>
                  </label>
                )}

                <div className="pt-4 flex flex-col gap-2">
                  <button type="submit" disabled={loading} className="w-full py-3 bg-blue-600 text-white rounded-2xl text-[10px] font-black uppercase tracking-[0.2em] shadow-lg shadow-blue-500/20 hover:bg-blue-700 transition disabled:opacity-50">
                    Mettre à jour
                  </button>
                  {selectedEvent.extendedProps.groupId && (
                    <button type="button" onClick={handleUngroupEvent} className="w-full py-2 bg-amber-100 text-amber-800 rounded-xl text-[9px] font-black uppercase tracking-widest hover:bg-amber-200 transition">
                      Dégrouper cette classe
                    </button>
                  )}
                  <button type="button" onClick={handleDeleteSelectedEvent} className="w-full py-2 text-red-600 hover:bg-red-50 rounded-xl text-[9px] font-black uppercase tracking-widest transition">
                    Supprimer
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Mass Actions Modal */}
      {showMassActions && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50">
              <div>
                <h3 className="text-lg font-black text-slate-900 uppercase tracking-widest">⚡ Actions en masse</h3>
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1">Opérations globales sur le planning</p>
              </div>
              <button onClick={() => setShowMassActions(false)} className="h-8 w-8 bg-white border border-slate-200 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-900 transition">✕</button>
            </div>

            <div className="flex border-b border-slate-100">
              <button 
                onClick={() => setMassActionTab('delete')}
                className={`flex-1 py-3 text-[10px] font-black uppercase tracking-widest transition ${massActionTab === 'delete' ? 'text-red-600 border-b-2 border-red-600 bg-red-50' : 'text-slate-400 hover:text-slate-600'}`}
              >
                🗑️ Purge Massive
              </button>
              <button 
                onClick={() => setMassActionTab('duplicate')}
                className={`flex-1 py-3 text-[10px] font-black uppercase tracking-widest transition ${massActionTab === 'duplicate' ? 'text-blue-600 border-b-2 border-blue-600 bg-blue-50' : 'text-slate-400 hover:text-slate-600'}`}
              >
                📋 Duplication Massive
              </button>
            </div>

            <div className="p-6 overflow-y-auto custom-scrollbar">
              {massActionTab === 'delete' && (
                <div className="space-y-6">
                  <div className="bg-red-50 text-red-700 p-4 rounded-2xl border border-red-100">
                    <p className="text-xs font-bold leading-relaxed">
                      ⚠️ ATTENTION : Cette action est irréversible. Elle supprimera **définitivement** tous les cours (et leurs demandes de remplacement) planifiés après la date que vous allez sélectionner.
                    </p>
                  </div>
                  
                  <div className="space-y-4">
                    <div>
                      <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Date de début de purge</label>
                      <input 
                        type="date"
                        value={massDeleteDate}
                        onChange={e => setMassDeleteDate(e.target.value)}
                        className="w-full rounded-2xl border-slate-200 text-sm focus:ring-red-500/20 focus:border-red-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Tapez "OUI" pour confirmer</label>
                      <input 
                        type="text"
                        placeholder="OUI"
                        value={massDeleteConfirm}
                        onChange={e => setMassDeleteConfirm(e.target.value.toUpperCase())}
                        className="w-full rounded-2xl border-slate-200 text-sm focus:ring-red-500/20 focus:border-red-500 font-black uppercase"
                      />
                    </div>
                    <button 
                      onClick={handleMassDelete}
                      disabled={isMassActionPending || massDeleteConfirm !== "OUI" || !massDeleteDate}
                      className="w-full py-4 bg-red-600 text-white rounded-2xl text-[10px] font-black uppercase tracking-widest hover:bg-red-700 transition disabled:opacity-50"
                    >
                      {isMassActionPending ? "Suppression en cours..." : "Supprimer définitivement"}
                    </button>
                  </div>
                </div>
              )}

              {massActionTab === 'duplicate' && (
                <div className="space-y-6">
                  <div className="bg-blue-50 text-blue-700 p-4 rounded-2xl border border-blue-100">
                    <p className="text-xs font-bold leading-relaxed">
                      Sélectionnez une période source (ex: une semaine). Le système copiera **tous les cours** de cette période, avec le même rythme, vers le futur. Les jours fériés seront automatiquement enjambés.
                    </p>
                  </div>
                  
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Période Source : Du</label>
                      <input 
                        type="date"
                        value={massDupStart}
                        onChange={e => setMassDupStart(e.target.value)}
                        className="w-full rounded-2xl border-slate-200 text-sm focus:ring-blue-500/20"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Au (inclus)</label>
                      <input 
                        type="date"
                        value={massDupEnd}
                        onChange={e => setMassDupEnd(e.target.value)}
                        className="w-full rounded-2xl border-slate-200 text-sm focus:ring-blue-500/20"
                      />
                    </div>
                  </div>

                  <div className="space-y-4 pt-4 border-t border-slate-100">
                    <h4 className="text-[10px] font-black text-slate-900 uppercase tracking-widest">Filtres (Optionnels)</h4>
                    <p className="text-[9px] text-slate-400 font-bold -mt-2">Laissez vide pour tout copier</p>
                    
                    <div className="grid grid-cols-3 gap-4">
                      <div>
                        <label className="block text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Classe</label>
                        <select value={massDupClass} onChange={e => setMassDupClass(e.target.value)} className="w-full rounded-xl border-slate-200 text-xs py-2">
                          <option value="">Toutes</option>
                          {classes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Professeur</label>
                        <select value={massDupTeacher} onChange={e => setMassDupTeacher(e.target.value)} className="w-full rounded-xl border-slate-200 text-xs py-2">
                          <option value="">Tous</option>
                          {teachers.map(t => <option key={t.id} value={t.id}>{t.firstName} {t.lastName}</option>)}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1">Salle</label>
                        <select value={massDupRoom} onChange={e => setMassDupRoom(e.target.value)} className="w-full rounded-xl border-slate-200 text-xs py-2">
                          <option value="">Toutes</option>
                          {rooms.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
                        </select>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-4 pt-4 border-t border-slate-100">
                    <h4 className="text-[10px] font-black text-slate-900 uppercase tracking-widest">Récurrence</h4>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Rythme</label>
                        <select value={massDupInterval} onChange={e => setMassDupInterval(Number(e.target.value))} className="w-full rounded-2xl border-slate-200 text-sm focus:ring-blue-500/20">
                          <option value={1}>Toutes les semaines (1/1)</option>
                          <option value={2}>Une semaine sur deux (1/2)</option>
                          <option value={3}>Une semaine sur trois (1/3)</option>
                          <option value={4}>Une semaine sur quatre (1/4)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Nombre de copies (Occurrences)</label>
                        <input 
                          type="number"
                          min="1" max="52"
                          value={massDupOccurrences}
                          onChange={e => setMassDupOccurrences(Number(e.target.value))}
                          className="w-full rounded-2xl border-slate-200 text-sm focus:ring-blue-500/20"
                        />
                      </div>
                    </div>
                  </div>

                  <button 
                    onClick={handleMassDuplicate}
                    disabled={isMassActionPending || !massDupStart || !massDupEnd}
                    className="w-full py-4 bg-blue-600 text-white rounded-2xl text-[10px] font-black uppercase tracking-widest hover:bg-blue-700 transition shadow-lg shadow-blue-500/20 disabled:opacity-50 mt-4"
                  >
                    {isMassActionPending ? "Génération en cours..." : "Lancer la duplication"}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
