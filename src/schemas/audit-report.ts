import { z } from "zod";

/**
 * Contrato de salida de una auditoría.
 *
 * Claves en inglés (convención de industria y coherencia con el ejemplo del
 * proyecto); contenido en español, que es lo que lee el dueño del negocio.
 * Este esquema es la fuente de verdad: de él salen el JSON Schema que se manda
 * a la API y la validación local.
 */

export const SEVERITIES = ["high", "medium", "low"] as const;
export const CATEGORIES = ["seo", "performance", "ux", "trust"] as const;

const severity = z.enum(SEVERITIES);
const category = z.enum(CATEGORIES);

/** Puntuación 0-100. El rango NO lo garantiza la API: lo validamos aquí. */
const score = z.number().int().min(0).max(100);

export const findingSchema = z.object({
  category,
  severity,
  issue: z.string().min(1).describe("El problema, en una frase, en español."),
  evidence: z
    .string()
    .min(1)
    .describe(
      "Dato concreto observado en el sitio que respalda el problema. Sin evidencia no hay hallazgo.",
    ),
});

export const quickWinSchema = z.object({
  action: z.string().min(1).describe("Acción concreta, en imperativo."),
  impact: severity.describe("Impacto comercial esperado."),
  effort: severity.describe("Esfuerzo de implementación: low = se hace en una tarde."),
});

export const auditReportSchema = z.object({
  url: z.string().describe("URL auditada, tal como se pidió."),
  final_url: z
    .string()
    .nullable()
    .describe("URL final tras redirecciones, o null si nunca respondió."),

  unreachable: z
    .boolean()
    .describe("true si el sitio no se pudo descargar (dominio caído, bloqueo, timeout)."),
  incomplete: z
    .boolean()
    .describe("true si la auditoría se cortó antes de terminar y el informe es parcial."),

  overall_score: score.describe("Puntuación global 0-100 del sitio como herramienta comercial."),
  scores: z
    .object({
      seo: score,
      performance: score,
      ux: score,
      trust: score,
    })
    .describe("Puntuación por categoría, 0-100."),

  findings: z
    .array(findingSchema)
    .describe("Problemas detectados, ordenados por impacto comercial."),

  quick_wins: z
    .array(quickWinSchema)
    .describe("Acciones de alto impacto y bajo esfuerzo, listas para proponer."),

  pitch: z
    .string()
    .min(1)
    .describe(
      "Mensaje comercial breve para enviar al lead, en español, citando solo hallazgos reales de este informe.",
    ),
});

export type AuditReport = z.infer<typeof auditReportSchema>;
export type Finding = z.infer<typeof findingSchema>;

/**
 * Forma del JSON incrustada en el prompt.
 * Redundante con el esquema que impone la API a propósito: el modelo escribe
 * mejor cuando ve la forma esperada, no solo cuando se le restringe la salida.
 */
export const REPORT_SHAPE = `{
  "url": "https://...",
  "final_url": "https://..." | null,
  "unreachable": false,
  "incomplete": false,
  "overall_score": 0-100,
  "scores": { "seo": 0-100, "performance": 0-100, "ux": 0-100, "trust": 0-100 },
  "findings": [
    { "category": "seo|performance|ux|trust", "severity": "high|medium|low",
      "issue": "...", "evidence": "dato concreto observado" }
  ],
  "quick_wins": [
    { "action": "...", "impact": "high|medium|low", "effort": "high|medium|low" }
  ],
  "pitch": "mensaje comercial breve en español"
}`;

/**
 * Reporte mínimo válido para cuando el modelo no logra producir uno.
 * Se construye en código: si el sitio no responde o el bucle se corta, no tiene
 * sentido gastar más llamadas para obtener un JSON que ya sabemos escribir.
 */
export function buildFallbackReport(params: {
  url: string;
  finalUrl?: string | null;
  unreachable: boolean;
  incomplete: boolean;
  reason: string;
}): AuditReport {
  return {
    url: params.url,
    final_url: params.finalUrl ?? null,
    unreachable: params.unreachable,
    incomplete: params.incomplete,
    overall_score: 0,
    scores: { seo: 0, performance: 0, ux: 0, trust: 0 },
    findings: [
      {
        category: "trust",
        severity: "high",
        issue: params.unreachable
          ? "El sitio no está accesible"
          : "La auditoría no pudo completarse",
        evidence: params.reason,
      },
    ],
    quick_wins: [],
    pitch: params.unreachable
      ? `El sitio de este negocio no está accesible: ${params.reason}. Cualquier cliente que busque la empresa en Google o reciba el enlace por WhatsApp se encuentra con un error. Verificar el dominio es la prioridad antes que cualquier otra mejora.`
      : `La auditoría quedó incompleta: ${params.reason}. Conviene repetirla antes de contactar al lead.`,
  };
}
