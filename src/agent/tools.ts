import { z } from "zod";
import type Anthropic from "@anthropic-ai/sdk";
import {
  FETCH_WEBSITE_TOOL,
  fetchWebsite,
  formatToolResult,
} from "../tools/fetch-website.js";

/**
 * Tope de descargas por auditoría. Es la salvaguarda dura contra el crawling
 * profundo: el system prompt lo pide, pero solo el código lo garantiza.
 * 1 home + 5 páginas de primer nivel.
 */
const MAX_FETCHES = 6;

/** Todas las definiciones que se envían al modelo. */
export const TOOL_DEFINITIONS: Anthropic.Tool[] = [FETCH_WEBSITE_TOOL];

/**
 * Estado compartido entre llamadas de una misma auditoría.
 * Vive fuera del modelo: el modelo no puede modificarlo pidiéndolo.
 */
export interface ToolContext {
  /** Dominio raíz autorizado. Se fija con la URL del lead. */
  rootHostname: string;
  /** Intentos de descarga, exitosos o no. Limita el alcance. */
  fetchCount: number;
  /** Descargas que devolvieron contenido. Si es 0, el sitio es inaccesible. */
  successfulFetches: number;
  /** URL final de la primera descarga exitosa, tras redirecciones. */
  finalUrl: string | null;
}

export interface ToolExecution {
  /** Texto que se devuelve al modelo dentro del tool_result. */
  content: string;
  /** Marca el tool_result con is_error sin romper el loop. */
  isError: boolean;
  /** Resumen de una línea para el progreso en terminal. */
  summary: string;
}

/** Esquema del input que manda el modelo. Nunca confiamos en su forma. */
const fetchWebsiteInput = z.object({
  url: z.string().min(1, "La URL no puede estar vacía"),
});

/** `www.foo.com` y `foo.com` son el mismo negocio. */
function normalizeHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, "");
}

export function createToolContext(targetUrl: string): ToolContext {
  return {
    rootHostname: normalizeHost(new URL(targetUrl).hostname),
    fetchCount: 0,
    successfulFetches: 0,
    finalUrl: null,
  };
}

/**
 * Ejecuta una tool solicitada por el modelo.
 *
 * NUNCA lanza: cualquier fallo (input inválido, fuera de alcance, red caída)
 * vuelve como `isError: true` para que el loop lo entregue como tool_result
 * y el agente pueda corregir el rumbo.
 */
export async function runTool(
  name: string,
  rawInput: unknown,
  context: ToolContext,
): Promise<ToolExecution> {
  if (name !== FETCH_WEBSITE_TOOL.name) {
    return {
      content: `La herramienta "${name}" no existe. Disponibles: ${TOOL_DEFINITIONS.map((t) => t.name).join(", ")}.`,
      isError: true,
      summary: "herramienta desconocida",
    };
  }

  const parsed = fetchWebsiteInput.safeParse(rawInput);

  if (!parsed.success) {
    return {
      content: `Input inválido para fetch_website: ${parsed.error.issues.map((i) => i.message).join("; ")}. Se espera { "url": "https://..." }.`,
      isError: true,
      summary: "input inválido",
    };
  }

  // Alcance: mismo dominio. Impuesto aquí, no solo pedido en el prompt.
  let requestedHost: string;
  try {
    requestedHost = normalizeHost(new URL(parsed.data.url).hostname);
  } catch {
    return {
      content: `URL mal formada: "${parsed.data.url}".`,
      isError: true,
      summary: "URL mal formada",
    };
  }

  if (requestedHost !== context.rootHostname) {
    return {
      content:
        `Fuera de alcance: solo se audita el dominio ${context.rootHostname}, ` +
        `y "${parsed.data.url}" pertenece a ${requestedHost}. ` +
        `No sigas enlaces externos; concluye la auditoría con lo que tengas del dominio del negocio.`,
      isError: true,
      summary: `fuera de alcance (${requestedHost})`,
    };
  }

  if (context.fetchCount >= MAX_FETCHES) {
    return {
      content:
        `Límite de ${MAX_FETCHES} descargas alcanzado para esta auditoría. ` +
        `No pidas más páginas: redacta el informe con la evidencia que ya recogiste.`,
      isError: true,
      summary: `límite de ${MAX_FETCHES} descargas`,
    };
  }

  context.fetchCount += 1;
  const result = await fetchWebsite({ url: parsed.data.url });

  if (!result.ok) {
    return {
      content: formatToolResult(result),
      isError: true,
      summary: result.reason,
    };
  }

  context.successfulFetches += 1;
  context.finalUrl ??= result.finalUrl;

  // Si el dominio del lead redirige a otro, ese pasa a ser el dominio autorizado.
  if (result.domainChanged && context.fetchCount === 1) {
    context.rootHostname = normalizeHost(new URL(result.finalUrl).hostname);
  }

  return {
    content: formatToolResult(result),
    isError: false,
    summary: `HTTP ${result.status}, ${Math.round(result.responseTimeMs)} ms, ${(result.htmlBytes / 1024).toFixed(0)} KB`,
  };
}
