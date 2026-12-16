import { NextResponse, type NextRequest } from "next/server";
import { getSessionWithPermission, permissionDeniedMessage } from "@/lib/authz";
import { loadStudentFiche, renderStudentFicheHtml, studentFicheFileName } from "@/lib/student-fiche";

export const dynamic = "force-dynamic";

/**
 * Fiche élève complète (synthèse + détails) pour l'administration.
 * - `?format=html` (défaut) : affichage dans le navigateur ;
 * - `?format=html&download=1` : téléchargement du fichier .html autonome ;
 * - `?format=pdf` : ouverture avec la boîte d'impression (« Enregistrer en PDF »).
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionWithPermission("canManageUsers");
  if (!session) {
    return NextResponse.json({ error: permissionDeniedMessage("canManageUsers") }, { status: 403 });
  }

  const { id } = await params;
  const data = await loadStudentFiche(id);
  if (!data) return NextResponse.json({ error: "Élève introuvable." }, { status: 404 });
  if (data.student.role !== "STUDENT") {
    return NextResponse.json({ error: "Cet utilisateur n'est pas un élève." }, { status: 400 });
  }

  const format = request.nextUrl.searchParams.get("format") === "pdf" ? "pdf" : "html";
  const download = request.nextUrl.searchParams.get("download") === "1";

  const html = renderStudentFicheHtml(data, {
    autoPrint: format === "pdf",
    generatedBy: session.user.name || "Administration",
  });

  const headers: Record<string, string> = {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store, private",
    "X-Robots-Tag": "noindex",
  };
  if (format === "html" && download) {
    headers["Content-Disposition"] = `attachment; filename="${studentFicheFileName(data, "html")}"`;
  }
  return new NextResponse(html, { headers });
}
