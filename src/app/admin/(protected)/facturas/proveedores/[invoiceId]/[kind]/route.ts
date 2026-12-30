import { NextResponse } from "next/server";
import { invoiceFileUrl } from "@/features/invoices/storage";
import { prisma } from "@/lib/prisma";
import { requireExpenseRole } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

/** Opens a supplier invoice's XML or PDF through a one-minute link. */
export async function GET(_request: Request, { params }: { params: Promise<{ invoiceId: string; kind: string }> }) {
  try {
    await requireExpenseRole();
  } catch {
    return new Response("No autorizado", { status: 403 });
  }

  const { invoiceId, kind } = await params;
  if (kind !== "xml" && kind !== "pdf") return new Response("No encontrado", { status: 404 });

  const invoice = await prisma.supplierInvoice.findUnique({
    where: { id: invoiceId },
    select: { xmlPath: true, pdfPath: true },
  });
  const path = kind === "xml" ? invoice?.xmlPath : invoice?.pdfPath;
  const url = path ? await invoiceFileUrl(path, "supplier-invoices") : null;
  return url ? NextResponse.redirect(url) : new Response("No encontrado", { status: 404 });
}
