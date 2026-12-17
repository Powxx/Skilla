import { describe, expect, it } from "vitest";
import { applyDeduction, applyRestoration } from "@/lib/conduct-points";

describe("points de conduite", () => {
  it("retire le coût complet quand le solde suffit", () => {
    expect(applyDeduction(80, 10)).toEqual({ newPoints: 70, deducted: 10 });
  });

  it("ne descend pas sous 0 et ne compte que les points réellement retirés", () => {
    expect(applyDeduction(5, 10)).toEqual({ newPoints: 0, deducted: 5 });
  });

  it("ignore un coût négatif", () => {
    expect(applyDeduction(50, -10)).toEqual({ newPoints: 50, deducted: 0 });
  });

  it("retrait puis annulation : l'élève retrouve exactement son solde de départ", () => {
    const { newPoints, deducted } = applyDeduction(5, 10);
    expect(applyRestoration(newPoints, deducted).newPoints).toBe(5);
  });

  it("la restitution ne dépasse pas 100", () => {
    expect(applyRestoration(95, 10)).toEqual({ newPoints: 100, restored: 5 });
  });
});
