import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
  grade: { findMany: vi.fn() },
  dispensation: { findMany: vi.fn() },
  lesson: { findMany: vi.fn() },
  subjectAppraisal: { findMany: vi.fn() },
  reportCard: { findUnique: vi.fn() },
}));

vi.mock("@/lib/prisma", () => ({ default: prismaMock, prisma: prismaMock }));

import { buildBulletin } from "@/lib/report-cards";

const maths = { name: "Maths" };
const francais = { name: "Français" };
const grade = (studentId: string, subjectId: string, value: number, coefficient: number, subject = maths) => ({
  studentId, subjectId, value, coefficient, comment: null, subject,
});

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.lesson.findMany.mockResolvedValue([]);
  prismaMock.subjectAppraisal.findMany.mockResolvedValue([]);
  prismaMock.reportCard.findUnique.mockResolvedValue(null);
  prismaMock.dispensation.findMany.mockResolvedValue([]);
});

describe("buildBulletin", () => {
  it("pondère la moyenne de l'élève par les coefficients et calcule la moyenne de classe", async () => {
    prismaMock.grade.findMany.mockResolvedValue([
      grade("s1", "m", 10, 1),
      grade("s1", "m", 16, 2), // (10×1 + 16×2) / 3 = 14
      grade("s2", "m", 8, 1),
    ]);

    const b = await buildBulletin("s1", "c1", "sem1");
    const row = b.subjects.find((s) => s.subjectId === "m")!;
    expect(row.average).toBeCloseTo(14);
    expect(row.classAverage).toBeCloseTo((10 + 32 + 8) / 4);
    expect(b.isValidated).toBe(false);
  });

  it("une matière dispensée n'a ni moyenne ni appréciation", async () => {
    prismaMock.grade.findMany.mockResolvedValue([grade("s1", "f", 12, 1, francais)]);
    prismaMock.dispensation.findMany.mockResolvedValue([{ subjectId: "f" }]);

    const b = await buildBulletin("s1", "c1", "sem1");
    const row = b.subjects.find((s) => s.subjectId === "f")!;
    expect(row.isDispensed).toBe(true);
    expect(row.average).toBeNull();
    expect(row.appraisal).toBe("");
  });

  it("une matière enseignée sans note apparaît sans moyenne", async () => {
    prismaMock.grade.findMany.mockResolvedValue([]);
    prismaMock.lesson.findMany.mockResolvedValue([
      { subjectId: "m", subject: maths, teacher: { firstName: "Ana", lastName: "Lopez" }, substitute: null },
    ]);

    const b = await buildBulletin("s1", "c1", "sem1");
    expect(b.subjects).toEqual([
      expect.objectContaining({ subjectId: "m", teacherNames: "LOPEZ Ana", average: null, classAverage: null }),
    ]);
  });
});
