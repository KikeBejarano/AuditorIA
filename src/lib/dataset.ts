import { readFile } from "node:fs/promises";
import path from "node:path";

/**
 * Lectura de datasets de leads exportados desde Apify.
 *
 * Se aceptan CSV y JSON porque el actor de Apify exporta en ambos, y los
 * nombres de campo varían entre actores: por eso hay normalización por alias
 * en vez de exigir un esquema fijo.
 */

export interface Lead {
  businessName: string;
  /** null cuando el negocio no tiene web: ese es, irónicamente, el mejor lead. */
  websiteUrl: string | null;
  category: string | null;
  city: string | null;
}

/** Nombres que usan los distintos actores de Apify para el mismo dato. */
const ALIASES = {
  businessName: ["businessname", "business_name", "name", "title", "companyname", "negocio"],
  websiteUrl: ["websiteurl", "website_url", "website", "url", "site", "web", "sitio"],
  category: ["category", "categoryname", "categories", "type", "rubro", "categoria"],
  city: ["city", "locality", "town", "ciudad"],
} as const;

/**
 * Parser CSV completo: comillas dobles, comas dentro de campos, comillas
 * escapadas (`""`) y saltos de línea dentro de un campo entrecomillado.
 * Un `split(",")` falla con "Clínica Dental, C.A." — que es un nombre normal.
 */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  /**
   * Una comilla solo delimita si abre el campo. En medio es un carácter
   * literal: `Taller "El Rapido"` es un nombre de negocio real y un export
   * mal escapado no debe perder las comillas. Es lo que hace Excel.
   */
  let atFieldStart = true;

  // El BOM de Excel se cuela en el nombre de la primera columna si no se quita.
  const input = text.replace(/^﻿/, "");

  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];

    if (inQuotes) {
      if (char === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"' && atFieldStart) {
      inQuotes = true;
      atFieldStart = false;
    } else if (char === ",") {
      row.push(field);
      field = "";
      atFieldStart = true;
    } else if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      atFieldStart = true;
    } else if (char !== "\r") {
      field += char;
      atFieldStart = false;
    }
  }

  // Última fila si el archivo no termina en salto de línea.
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  const header = rows.shift();
  if (!header) {
    return [];
  }

  return rows
    .filter((cells) => cells.some((cell) => cell.trim() !== ""))
    .map((cells) => {
      const record: Record<string, string> = {};
      header.forEach((key, index) => {
        record[key.trim()] = (cells[index] ?? "").trim();
      });
      return record;
    });
}

/** Busca el primer alias presente en el registro, sin distinguir mayúsculas. */
function pick(record: Record<string, unknown>, aliases: readonly string[]): string | null {
  const lowered = new Map<string, unknown>();
  for (const [key, value] of Object.entries(record)) {
    lowered.set(key.toLowerCase().replace(/[\s_-]/g, ""), value);
  }

  for (const alias of aliases) {
    const value = lowered.get(alias.replace(/[\s_-]/g, ""));

    if (typeof value === "string" && value.trim() !== "") {
      return value.trim();
    }

    // Algunos actores devuelven las categorías como array.
    if (Array.isArray(value) && value.length > 0 && typeof value[0] === "string") {
      return value[0];
    }
  }

  return null;
}

/** Descarta valores que no son URLs auditables (vacíos, "N/A", redes sociales). */
function normalizeWebsite(raw: string | null): string | null {
  if (!raw) {
    return null;
  }

  const value = raw.trim();

  if (value === "" || /^(n\/?a|null|none|sin web|-)$/i.test(value)) {
    return null;
  }

  // Apify a veces devuelve el dominio sin protocolo.
  const withProtocol = /^https?:\/\//i.test(value) ? value : `https://${value}`;

  try {
    const url = new URL(withProtocol);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function toLead(record: Record<string, unknown>): Lead {
  return {
    businessName: pick(record, ALIASES.businessName) ?? "(sin nombre)",
    websiteUrl: normalizeWebsite(pick(record, ALIASES.websiteUrl)),
    category: pick(record, ALIASES.category),
    city: pick(record, ALIASES.city),
  };
}

/**
 * Carga un dataset de leads desde CSV o JSON.
 * El formato se detecta por extensión y, si no la hay, por el contenido.
 */
export async function loadLeads(filePath: string): Promise<Lead[]> {
  const text = await readFile(filePath, "utf8");
  const extension = path.extname(filePath).toLowerCase();

  const looksLikeJson = text.trimStart().startsWith("[") || text.trimStart().startsWith("{");

  if (extension === ".json" || (extension !== ".csv" && looksLikeJson)) {
    const parsed: unknown = JSON.parse(text);

    // Apify exporta un array; algunos formatos envuelven en { items: [...] }.
    const items = Array.isArray(parsed)
      ? parsed
      : typeof parsed === "object" && parsed !== null && "items" in parsed
        ? (parsed as { items: unknown }).items
        : null;

    if (!Array.isArray(items)) {
      throw new Error(
        "El JSON no contiene un array de leads (ni en la raíz ni en la clave \"items\").",
      );
    }

    return items
      .filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null)
      .map(toLead);
  }

  return parseCsv(text).map(toLead);
}
