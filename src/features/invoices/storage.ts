import { randomUUID } from "node:crypto";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const BUCKET = "customer-invoices";
/** Vercel functions accept at most ~4.5 MB of body, so XML and PDF together stay under this. */
export const MAX_INVOICE_BYTES = 4 * 1024 * 1024;
const CONTENT_TYPES = { xml: "application/xml", pdf: "application/pdf" } as const;

export class InvoiceStorageError extends Error {}

/** Stores one invoice file in the private bucket (created on first use) and returns its path. */
export async function storeInvoiceFile(bytes: Uint8Array, kind: "xml" | "pdf") {
  const storage = createSupabaseAdminClient().storage;
  const path = `${randomUUID()}.${kind}`;
  const options = { contentType: CONTENT_TYPES[kind] };
  let upload = await storage.from(BUCKET).upload(path, bytes, options);
  if (upload.error && /not found|bucket/i.test(upload.error.message)) {
    await storage.createBucket(BUCKET, {
      public: false,
      fileSizeLimit: MAX_INVOICE_BYTES,
      allowedMimeTypes: Object.values(CONTENT_TYPES),
    });
    upload = await storage.from(BUCKET).upload(path, bytes, options);
  }
  if (upload.error) throw new InvoiceStorageError("No se pudo guardar el archivo de la factura.");
  return path;
}

/** A link that opens the private file for one minute. */
export async function invoiceFileUrl(path: string) {
  const { data, error } = await createSupabaseAdminClient().storage.from(BUCKET).createSignedUrl(path, 60);
  return error ? null : data.signedUrl;
}
