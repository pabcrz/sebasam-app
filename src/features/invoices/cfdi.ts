import { XMLParser } from "fast-xml-parser";

export type ParsedCfdi = {
  uuid: string;
  series: string | null;
  folio: string | null;
  issuedAt: Date;
  issuerRfc: string;
  receiverRfc: string;
  receiverName: string | null;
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

function attr(node: Node | undefined, name: string): string | null {
  const value = node?.[`@_${name}`];
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function required(node: Node | undefined, name: string): string {
  const value = attr(node, name);
  if (value === null) throw new CfdiError(INVALID);
  return value;
}

function toCents(value: string): number {
  if (!/^\d+(\.\d+)?$/.test(value)) throw new CfdiError(INVALID);
  return Math.round(Number(value) * 100);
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
  const issuerRfc = required(child(root, "Emisor"), "Rfc");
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
    subtotalCents: toCents(subtotal),
    totalCents: toCents(total),
    withheldCents: withheld ? toCents(withheld) : 0,
    paymentMethod,
  };
}
