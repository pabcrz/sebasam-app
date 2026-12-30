import { XMLParser } from "fast-xml-parser";

/** A line as the CFDI states it. Quantity and unit price stay as the XML's decimal text so piece costs never round. */
export type CfdiLine = {
  description: string;
  quantity: string;
  unit: string | null;
  unitPrice: string;
  totalCents: number;
  discountCents: number;
};

export type ParsedCfdi = {
  uuid: string;
  series: string | null;
  folio: string | null;
  issuedAt: Date;
  issuerRfc: string;
  receiverRfc: string;
  receiverName: string | null;
  issuerName: string | null;
  lines: CfdiLine[];
  subtotalCents: number;
  totalCents: number;
  withheldCents: number;
  paymentMethod: "PUE" | "PPD";
};

export class CfdiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CfdiError";
  }
}

const INVALID = "El archivo no es un XML de factura válido.";
const UNSUPPORTED = "Solo se admiten facturas CFDI 4.0 de ingreso en pesos mexicanos.";

type Node = Record<string, unknown>;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true,
  parseAttributeValue: false,
  parseTagValue: false,
  processEntities: false,
});

function child(node: Node | undefined, name: string): Node | undefined {
  const value = node?.[name];
  const first = Array.isArray(value) ? value[0] : value;
  return first && typeof first === "object" ? (first as Node) : undefined;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** Only the predefined and numeric XML entities: the parser leaves them raw and custom ones are rejected with the DOCTYPE. */
function decode(value: string) {
  return value.replace(/&(amp|lt|gt|quot|apos|#\d{1,6}|#x[0-9a-fA-F]{1,5});/g, (match, name: string) => {
    if (!name.startsWith("#")) return ENTITIES[name];
    const code = name[1] === "x" ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

function attr(node: Node | undefined, name: string): string | null {
  const value = node?.[`@_${name}`];
  return typeof value === "string" && value.trim() !== "" ? decode(value.trim()) : null;
}

function required(node: Node | undefined, name: string): string {
  const value = attr(node, name);
  if (value === null) throw new CfdiError(INVALID);
  return value;
}

function decimal(value: string): string {
  if (!/^\d+(\.\d+)?$/.test(value)) throw new CfdiError(INVALID);
  return value;
}

function toCents(value: string): number {
  return Math.round(Number(decimal(value)) * 100);
}

function readLines(root: Node): CfdiLine[] {
  const concepts = child(root, "Conceptos")?.Concepto;
  const list = Array.isArray(concepts) ? concepts : concepts ? [concepts] : [];
  return (list as Node[]).map((concept) => ({
    description: required(concept, "Descripcion"),
    quantity: decimal(required(concept, "Cantidad")),
    unit: attr(concept, "Unidad") ?? attr(concept, "ClaveUnidad"),
    unitPrice: decimal(required(concept, "ValorUnitario")),
    totalCents: toCents(required(concept, "Importe")),
    discountCents: toCents(attr(concept, "Descuento") ?? "0"),
  }));
}

/** Reads the data the app needs from a stamped CFDI 4.0 of type income, in pesos. Never fetches anything external. */
export function parseCfdi(xml: string): ParsedCfdi {
  const text = xml.replace(/^﻿/, "");
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new CfdiError(INVALID);

  let root: Node | undefined;
  try {
    root = child(parser.parse(text) as Node, "Comprobante");
  } catch {
    throw new CfdiError(INVALID);
  }
  if (!root) throw new CfdiError(INVALID);

  const total = required(root, "Total");
  const subtotal = required(root, "SubTotal");
  const paymentMethod = required(root, "MetodoPago");
  const issuedAtText = required(root, "Fecha");
  const issuer = child(root, "Emisor");
  const issuerRfc = required(issuer, "Rfc");
  const receiver = child(root, "Receptor");
  const receiverRfc = required(receiver, "Rfc");
  if (paymentMethod !== "PUE" && paymentMethod !== "PPD") throw new CfdiError(INVALID);

  if (attr(root, "Version") !== "4.0" || attr(root, "TipoDeComprobante") !== "I" || attr(root, "Moneda") !== "MXN") {
    throw new CfdiError(UNSUPPORTED);
  }

  // The SAT writes the issue date without a zone; the business works on Mexico City time (UTC-6 all year).
  const issuedAt = new Date(`${issuedAtText}-06:00`);
  if (Number.isNaN(issuedAt.getTime())) throw new CfdiError(INVALID);

  const uuid = attr(child(child(root, "Complemento"), "TimbreFiscalDigital"), "UUID");
  if (!uuid) throw new CfdiError("El XML no está timbrado.");

  const withheld = attr(child(root, "Impuestos"), "TotalImpuestosRetenidos");

  return {
    uuid: uuid.toUpperCase(),
    series: attr(root, "Serie"),
    folio: attr(root, "Folio"),
    issuedAt,
    issuerRfc: issuerRfc.toUpperCase(),
    receiverRfc: receiverRfc.toUpperCase(),
    receiverName: attr(receiver, "Nombre"),
    issuerName: attr(issuer, "Nombre"),
    lines: readLines(root),
    subtotalCents: toCents(subtotal),
    totalCents: toCents(total),
    withheldCents: withheld ? toCents(withheld) : 0,
    paymentMethod,
  };
}
