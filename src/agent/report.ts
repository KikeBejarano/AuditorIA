import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import {
  auditReportSchema,
  buildFallbackReport,
  REPORT_SHAPE,
  type AuditReport,
} from "../schemas/audit-report.js";
import { parseJsonFromText } from "./extract-json.js";

/** Con streaming el techo puede ser generoso: un informe largo no se trunca. */
const MAX_TOKENS = 8192;

/** Instrucción del turno de cierre: ya no hay tools, solo el informe. */
function finalInstruction(targetUrl: string): string {
  return `Cierra la auditoría de ${targetUrl}. Devuelve ÚNICAMENTE un objeto JSON con esta forma, sin texto alrededor:

${REPORT_SHAPE}

Reglas:
- Cada "evidence" debe citar algo que realmente observaste al descargar el sitio. Si no lo observaste, no lo afirmes.
- Las puntuaciones van de 0 a 100, enteras. Un sitio inaccesible puntúa 0.
- "quick_wins" son acciones de alto impacto y bajo esfuerzo: lo que el negocio puede resolver esta semana.
- "pitch" es para enviárselo al dueño del negocio: concreto, sin jerga, citando solo hallazgos de este informe.`;
}

export interface FinalizeParams {
  claude: Anthropic;
  model: string;
  system: string;
  /** Historial del agent loop, con toda la evidencia recogida. */
  messages: Anthropic.MessageParam[];
  targetUrl: string;
  finalUrl: string | null;
  /** Si nunca se descargó nada, el informe es de sitio inaccesible. */
  hadSuccessfulFetch: boolean;
  /** Si el bucle se cortó, el informe es parcial pase lo que pase. */
  loopIncomplete: boolean;
  onNotice?: (message: string) => void;
  /** Se llama con cada fragmento del JSON según lo escribe el modelo. */
  onDelta?: (delta: string) => void;
}

export interface FinalizeResult {
  report: AuditReport;
  /** true si hubo que reintentar tras un fallo de validación. */
  retried: boolean;
  /** true si el informe se construyó en código en vez de pedirlo al modelo. */
  usedFallback: boolean;
  /**
   * Por qué se construyó en código:
   * - "unreachable": por diseño, no había nada que auditar (0 llamadas al modelo).
   * - "validation_failed": el modelo no logró un JSON válido en dos intentos.
   */
  fallbackReason: "unreachable" | "validation_failed" | null;
  validationErrors: string[];
  usage: { inputTokens: number; outputTokens: number };
}

/** Resume los errores de Zod en algo que el modelo pueda corregir. */
function describeZodError(error: z.ZodError): string {
  return error.issues
    .map((issue) => `- ${issue.path.join(".") || "(raíz)"}: ${issue.message}`)
    .join("\n");
}

/**
 * Valida el texto de un turno contra el esquema.
 * Dos redes: primero se rescata el JSON del texto, luego se valida con Zod.
 */
function validate(
  raw: unknown,
): { ok: true; report: AuditReport } | { ok: false; error: string } {
  const parsed = auditReportSchema.safeParse(raw);

  if (parsed.success) {
    return { ok: true, report: parsed.data };
  }

  return { ok: false, error: describeZodError(parsed.error) };
}

/** Extrae el texto de un turno. */
function textOf(content: Anthropic.ContentBlock[]): string {
  return content
    .filter((block): block is Anthropic.TextBlock => block.type === "text")
    .map((block) => block.text)
    .join("\n");
}

/**
 * Pide el informe final en JSON y lo valida.
 *
 * Defensa en capas:
 * 1. Structured Outputs obliga al modelo a emitir JSON con la forma correcta.
 * 2. Si aun así llega texto, se rescata el objeto y se parsea con try/catch.
 * 3. Zod valida lo que la API no puede garantizar (rangos 0-100, campos no vacíos).
 * 4. Un único reintento devolviendo al modelo el error exacto de validación.
 * 5. Si nada funciona, se construye el informe de respaldo en código.
 */
export async function finalizeReport(params: FinalizeParams): Promise<FinalizeResult> {
  const usage = { inputTokens: 0, outputTokens: 0 };
  const validationErrors: string[] = [];

  // Sin fetch exitoso no hay nada que auditar: el informe se escribe en código.
  if (!params.hadSuccessfulFetch) {
    return {
      report: buildFallbackReport({
        url: params.targetUrl,
        finalUrl: params.finalUrl,
        unreachable: true,
        incomplete: params.loopIncomplete,
        reason: "el sitio no respondió a ninguna descarga",
      }),
      retried: false,
      usedFallback: true,
      fallbackReason: "unreachable",
      validationErrors,
      usage,
    };
  }

  const messages: Anthropic.MessageParam[] = [
    ...params.messages,
    { role: "user", content: finalInstruction(params.targetUrl) },
  ];

  let retried = false;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    // Streaming: el JSON se ve escribirse en vivo. `finalMessage()` devuelve el
    // turno completo con `parsed_output`, así que la validación no cambia.
    const stream = params.claude.messages.stream({
      model: params.model,
      max_tokens: MAX_TOKENS,
      // Sin thinking: el turno de cierre solo da forma a lo ya razonado, y así
      // el presupuesto de tokens queda íntegro para el JSON.
      thinking: { type: "disabled" },
      system: params.system,
      messages,
      output_config: { format: zodOutputFormat(auditReportSchema) },
    });

    if (params.onDelta) {
      const onDelta = params.onDelta;
      stream.on("text", (delta) => onDelta(delta));
    }

    const response = await stream.finalMessage();

    usage.inputTokens += response.usage.input_tokens;
    usage.outputTokens += response.usage.output_tokens;

    // `parsed_output` viene poblado cuando la API respetó el esquema.
    // Aun así lo revalidamos: los rangos 0-100 no son verificables por la API.
    let candidate: unknown = response.parsed_output;
    let parseError: string | null = null;

    if (candidate === null || candidate === undefined) {
      const rescued = parseJsonFromText(textOf(response.content));

      if (rescued.ok) {
        candidate = rescued.value;
      } else {
        parseError = rescued.error;
      }
    }

    if (parseError === null) {
      const result = validate(candidate);

      if (result.ok) {
        return {
          report: enforceInvariants(result.report, params),
          retried,
          usedFallback: false,
          fallbackReason: null,
          validationErrors,
          usage,
        };
      }

      parseError = result.error;
    }

    validationErrors.push(parseError);

    // Un único reintento, con el error exacto para que pueda corregirlo.
    if (attempt === 0) {
      retried = true;
      params.onNotice?.(`El informe no validó; reintentando una vez.\n${parseError}`);

      messages.push({ role: "assistant", content: response.content });
      messages.push({
        role: "user",
        content: `El JSON anterior no pasó la validación:\n\n${parseError}\n\nDevuelve el objeto corregido, solo JSON, respetando la forma indicada.`,
      });
    }
  }

  return {
    report: buildFallbackReport({
      url: params.targetUrl,
      finalUrl: params.finalUrl,
      unreachable: false,
      incomplete: true,
      reason: "el modelo no produjo un informe válido tras dos intentos",
    }),
    retried,
    usedFallback: true,
    fallbackReason: "validation_failed",
    validationErrors,
    usage,
  };
}

/**
 * Corrige lo que el código sabe con certeza y el modelo podría equivocar.
 * El modelo propone; los hechos verificables mandan.
 */
function enforceInvariants(report: AuditReport, params: FinalizeParams): AuditReport {
  return {
    ...report,
    url: params.targetUrl,
    final_url: params.finalUrl ?? report.final_url,
    unreachable: !params.hadSuccessfulFetch,
    incomplete: report.incomplete || params.loopIncomplete,
  };
}
