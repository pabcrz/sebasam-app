import { describe, expect, it } from "vitest";
import { CfdiError, parseCfdi } from "./cfdi";

const INVALID = "El archivo no es un XML de factura válido.";
const UNSUPPORTED = "Solo se admiten facturas CFDI 4.0 de ingreso en pesos mexicanos.";

function cfdiXml(overrides: Record<string, string | null> = {}, extra = { withholding: true, stamp: true }) {
  const attrs: Record<string, string | null> = {
    Version: "4.0",
    Serie: "A",
    Folio: "3175",
    Fecha: "2026-11-30T10:15:00",
    SubTotal: "10000.00",
    Total: "11475.00",
    Moneda: "MXN",
    TipoDeComprobante: "I",
    MetodoPago: "PUE",
    ...overrides,
  };
  const root = Object.entries(attrs)
    .filter(([, value]) => value !== null)
    .map(([key, value]) => `${key}="${value}"`)
    .join(" ");
  return `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" ${root}>
  <cfdi:Emisor Rfc="${overrides.EmisorRfc === null ? "" : "eku9003173c9"}" Nombre="TALLER DE PRUEBA" RegimenFiscal="626"/>
  <cfdi:Receptor Rfc="XEXX010101000" Nombre="CLIENTE DE PRUEBA" UsoCFDI="G03"/>
  <cfdi:Conceptos>
    <cfdi:Concepto ClaveProdServ="78181500" Cantidad="1" ClaveUnidad="E48" Descripcion="Servicio de taller" ValorUnitario="10000.00" Importe="10000.00">
      <cfdi:Impuestos><cfdi:Retenciones><cfdi:Retencion Importe="999.00"/></cfdi:Retenciones></cfdi:Impuestos>
    </cfdi:Concepto>
  </cfdi:Conceptos>
  <cfdi:Impuestos ${extra.withholding ? 'TotalImpuestosRetenidos="125.00"' : ""} TotalImpuestosTrasladados="1600.00"/>
  <cfdi:Complemento>${extra.stamp ? '<tfd:TimbreFiscalDigital UUID="3fa85f64-5717-4562-b3fc-2c963f66afa6" Version="1.1"/>' : ""}</cfdi:Complemento>
</cfdi:Comprobante>`;
}

describe("parseCfdi", () => {
  it("reads a stamped CFDI 4.0", () => {
    expect(parseCfdi(cfdiXml())).toEqual({
      uuid: "3FA85F64-5717-4562-B3FC-2C963F66AFA6",
      series: "A",
      folio: "3175",
      issuedAt: new Date("2026-11-30T16:15:00Z"),
      issuerRfc: "EKU9003173C9",
      receiverRfc: "XEXX010101000",
      receiverName: "CLIENTE DE PRUEBA",
      issuerName: "TALLER DE PRUEBA",
      lines: [{ description: "Servicio de taller", quantity: "1", unit: "E48", unitPrice: "10000.00", totalCents: 1000000, discountCents: 0 }],
      subtotalCents: 1000000,
      totalCents: 1147500,
      withheldCents: 12500,
      paymentMethod: "PUE",
    });
  });

  it("reads zero withholding when the invoice has none", () => {
    expect(parseCfdi(cfdiXml({}, { withholding: false, stamp: true })).withheldCents).toBe(0);
  });

  it("reads a deferred payment method and an invoice without series or folio", () => {
    const parsed = parseCfdi(cfdiXml({ MetodoPago: "PPD", Serie: null, Folio: null }));
    expect(parsed).toMatchObject({ paymentMethod: "PPD", series: null, folio: null });
  });

  it("accepts a BOM and other namespace prefixes", () => {
    const prefixed = cfdiXml().replaceAll("cfdi:", "c:").replace("xmlns:cfdi", "xmlns:c");
    expect(parseCfdi(`﻿${prefixed}`).totalCents).toBe(1147500);
  });

  it.each([
    ["not xml", "hola"],
    ["a DOCTYPE", `<!DOCTYPE x [<!ENTITY e "boom">]>${cfdiXml()}`],
    ["an ENTITY", cfdiXml().replace("?>", '?><!ENTITY e "boom">')],
    ["a missing total", cfdiXml({ Total: null })],
    ["a non-numeric total", cfdiXml({ Total: "abc" })],
    ["a missing issuer RFC", cfdiXml({ EmisorRfc: null })],
    ["a missing payment method", cfdiXml({ MetodoPago: null })],
    ["an unknown payment method", cfdiXml({ MetodoPago: "XYZ" })],
    ["an invalid date", cfdiXml({ Fecha: "ayer" })],
  ])("rejects %s", (_label, xml) => {
    expect(() => parseCfdi(xml)).toThrowError(new CfdiError(INVALID));
  });

  it.each([
    ["version 3.3", { Version: "3.3" }],
    ["a payment complement", { TipoDeComprobante: "P" }],
    ["a credit note", { TipoDeComprobante: "E" }],
    ["a foreign currency", { Moneda: "USD" }],
  ])("rejects %s", (_label, overrides) => {
    expect(() => parseCfdi(cfdiXml(overrides))).toThrowError(new CfdiError(UNSUPPORTED));
  });

  it("rejects an XML that is not stamped", () => {
    expect(() => parseCfdi(cfdiXml({}, { withholding: true, stamp: false }))).toThrowError(
      new CfdiError("El XML no está timbrado."),
    );
  });

  const withConcepts = (concepts: string) =>
    cfdiXml().replace(/<cfdi:Conceptos>[\s\S]*<\/cfdi:Conceptos>/, `<cfdi:Conceptos>${concepts}</cfdi:Conceptos>`);
  const concept = (description: string, price: string, extra = "") =>
    `<cfdi:Concepto Cantidad="100" ClaveUnidad="H87" ${extra} Descripcion="${description}" ValorUnitario="${price}" Importe="8.33"/>`;

  it("reads several lines in order, preferring Unidad over ClaveUnidad", () => {
    const xml = withConcepts(concept("Tornillo", "1.50", 'Unidad="PIEZA"') + concept("Tuerca", "2.00") + concept("Rondana", "3.00"));
    const { lines } = parseCfdi(xml);
    expect(lines.map((line) => line.description)).toEqual(["Tornillo", "Tuerca", "Rondana"]);
    expect(lines.map((line) => line.unit)).toEqual(["PIEZA", "H87", "H87"]);
  });

  it("reads the discount of a line", () => {
    expect(parseCfdi(withConcepts(concept("Tornillo", "1.00", 'Descuento="1.25"'))).lines[0].discountCents).toBe(125);
  });

  it("keeps the decimals of a unit price", () => {
    expect(parseCfdi(withConcepts(concept("Tornillo", "0.083333"))).lines[0]).toMatchObject({
      quantity: "100",
      unitPrice: "0.083333",
      totalCents: 833,
    });
  });

  it.each([
    ["a line without description", '<cfdi:Concepto Cantidad="1" ValorUnitario="1" Importe="1"/>'],
    ["a line with a non-numeric price", '<cfdi:Concepto Cantidad="1" Descripcion="X" ValorUnitario="abc" Importe="1"/>'],
  ])("rejects %s", (_label, line) => {
    expect(() => parseCfdi(withConcepts(line))).toThrowError(new CfdiError(INVALID));
  });

  it("gives a null issuer name when the XML has none", () => {
    expect(parseCfdi(cfdiXml().replace(' Nombre="TALLER DE PRUEBA"', "")).issuerName).toBeNull();
  });

  it("decodes XML entities in names, descriptions and tax ids", () => {
    const xml = withConcepts(concept("Perno 1/2&quot; &#38; tuerca", "1.00"))
      .replace('Nombre="TALLER DE PRUEBA"', 'Nombre="P&#xD1;A &amp; HIJOS"')
      .replace('Rfc="eku9003173c9"', 'Rfc="P&amp;H010101AB1"');
    const parsed = parseCfdi(xml);
    expect(parsed.issuerName).toBe("PÑA & HIJOS");
    expect(parsed.issuerRfc).toBe("P&H010101AB1");
    expect(parsed.lines[0].description).toBe('Perno 1/2" & tuerca');
  });
});
