import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { CfdiError } from "@/features/invoices/cfdi";
import { MAX_INVOICE_BYTES } from "@/features/invoices/storage";
import { previewSupplierInvoice, registerSupplierInvoice, SupplierInvoiceError } from "@/features/supplier-invoices/domain";
import { paymentFromForm } from "@/features/supplier-invoices/payment-form";
import { requireExpenseRole } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

const fail = (error: string) => NextResponse.json({ error }, { status: 400 });

/**
 * Reads a supplier's invoice XML. Without `confirm` it only returns what was read and the warnings;
 * with `confirm=1` it reads the files again (nothing from the client is trusted) and registers it,
 * with its payment when `paid=1`.
 */
export async function POST(request: Request) {
  let actorId: string | undefined;
  try {
    actorId = (await requireExpenseRole()).profile.id;
  } catch {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  }

  const form = await request.formData().catch(() => null);
  const xmlFile = form?.get("xml");
  const pdfFile = form?.get("pdf");
  if (!form || !(xmlFile instanceof File)) return fail("Falta el archivo XML.");
  const pdfPresent = pdfFile instanceof File && pdfFile.size > 0;
  if (xmlFile.size + (pdfPresent ? pdfFile.size : 0) > MAX_INVOICE_BYTES) return fail("Los archivos pesan más de 4 MB.");

  const xml = new Uint8Array(await xmlFile.arrayBuffer());
  const pdf = pdfPresent ? new Uint8Array(await pdfFile.arrayBuffer()) : undefined;
  if (pdf && new TextDecoder().decode(pdf.slice(0, 4)) !== "%PDF") return fail("El PDF no es válido.");

  try {
    if (form.get("confirm") !== "1") return NextResponse.json({ preview: await previewSupplierInvoice({ xml }) });

    const payment = form.get("paid") === "1" ? paymentFromForm(form) : undefined;
    if (payment && !Number.isFinite(payment.amountCents)) return fail("Monto inválido");
    const dueDate = form.get("dueDate");
    const result = await registerSupplierInvoice({ xml, pdf, dueDate: typeof dueDate === "string" && dueDate ? dueDate : null, payment, actorId });
    revalidatePath("/admin/facturas/proveedores");
    revalidatePath("/admin/balance");
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof SupplierInvoiceError || error instanceof CfdiError) return fail(error.message);
    throw error;
  }
}
