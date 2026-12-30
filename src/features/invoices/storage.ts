import { randomUUID } from "node:crypto";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export type InvoiceBucket = "customer-invoices" | "supplier-invoices";
/** Vercel functions accept at most ~4.5 MB of body, so XML and PDF together stay under this. */
export const MAX_INVOICE_BYTES = 4 * 1024 * 1024;
const CONTENT_TYPES = { xml: "application/xml", pdf: "application/pdf" } as const;

export class InvoiceStorageError extends Error {}

/** Stores one invoice file in the private bucket (created on first use) and returns its path. */
export async function storeInvoiceFile(bytes: Uint8Array, kind: "xml" | "pdf", bucket: InvoiceBucket = "customer-invoices") {
  const storage = createSupabaseAdminClient().storage;
  const path = `${randomUUID()}.${kind}`;
  const options = { contentType: CONTENT_TYPES[kind] };
  let upload = await storage.from(bucket).upload(path, bytes, options);
  if (upload.error && /not found|bucket/i.test(upload.error.message)) {
    await storage.createBucket(bucket, {
      public: false,
      fileSizeLimit: MAX_INVOICE_BYTES,
      allowedMimeTypes: Object.values(CONTENT_TYPES),
    });
    upload = await storage.from(bucket).upload(path, bytes, options);
  }
  if (upload.error) throw new InvoiceStorageError("No se pudo guardar el archivo de la factura.");
  return path;
}

/** Deletes files that ended up belonging to nothing. Best effort: a leftover file only costs storage. */
export async function removeInvoiceFiles(paths: string[], bucket: InvoiceBucket = "customer-invoices") {
  await createSupabaseAdminClient().storage.from(bucket).remove(paths).catch(() => undefined);
}

/** A link that opens the private file for one minute. */
export async function invoiceFileUrl(path: string, bucket: InvoiceBucket = "customer-invoices") {
  const { data, error } = await createSupabaseAdminClient().storage.from(bucket).createSignedUrl(path, 60);
  return error ? null : data.signedUrl;
}
