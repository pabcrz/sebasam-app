import { NextResponse } from "next/server";
import { CfdiError } from "@/features/invoices/cfdi";
import { InvoiceError, previewInvoice, registerInvoice } from "@/features/invoices/domain";
import { MAX_INVOICE_BYTES } from "@/features/invoices/storage";
import { requireOperationalRole } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

const fail = (error: string) => NextResponse.json({ error }, { status: 400 });

/**
 * Reads an invoice XML against a note. Without `confirm` it only returns what was read and the warnings;
 * with `confirm=1` it reads the files again (nothing from the client is trusted) and registers the invoice.
 */
export async function POST(request: Request) {
  let actorId: string | undefined;
  try {
    actorId = (await requireOperationalRole()).profile.id;
  } catch {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  }

  const form = await request.formData().catch(() => null);
  const payableNoteId = form?.get("payableNoteId");
  const xmlFile = form?.get("xml");
  const pdfFile = form?.get("pdf");
  if (typeof payableNoteId !== "string" || payableNoteId === "") return fail("Falta la nota.");
  if (!(xmlFile instanceof File)) return fail("Falta el archivo XML.");
  const pdfPresent = pdfFile instanceof File && pdfFile.size > 0;
  if (xmlFile.size + (pdfPresent ? pdfFile.size : 0) > MAX_INVOICE_BYTES) return fail("Los archivos pesan más de 4 MB.");

  const xml = new Uint8Array(await xmlFile.arrayBuffer());
  const pdf = pdfPresent ? new Uint8Array(await pdfFile.arrayBuffer()) : undefined;
  if (pdf && new TextDecoder().decode(pdf.slice(0, 4)) !== "%PDF") return fail("El PDF no es válido.");

  try {
    if (form?.get("confirm") === "1") {
      return NextResponse.json(await registerInvoice({ payableNoteId, xml, pdf, actorId }));
    }
    return NextResponse.json({ preview: await previewInvoice({ payableNoteId, xml }) });
  } catch (error) {
    if (error instanceof InvoiceError || error instanceof CfdiError) return fail(error.message);
    throw error;
  }
}
