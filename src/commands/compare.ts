import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { SYSTEM_PROMPT, getClaudeClient } from "../lib/claude.js";
import { CANDIDATES, type ModelCandidate } from "../lib/models.js";
import { estimateCost, type CostBreakdown } from "../lib/pricing.js";
import { describeError } from "../lib/errors.js";

/** Auditoría de prueba: la misma pregunta para todos los modelos. */
const DEFAULT_PROMPT =
  "Audita conceptualmente el sitio de una panadería en Maracaibo: enumera los 4 problemas más probables y qué haría con cada uno.";

/**
 * 2048 y no 1024: con 1024 ambos modelos truncan y sus tokens de salida
 * quedan clavados en el tope, lo que haría la comparación inútil.
 * Con margen suficiente, cada modelo se extiende lo que considera necesario
 * y esa diferencia SÍ es información sobre su costo real.
 */
const MAX_TOKENS = 2048;

/** Tamaño de lote hipotético para extrapolar la decisión. */
const BATCH_SIZE = 1000;

type ComparisonResult =
  | {
      status: "ok";
      modelId: string;
      label: string;
      latencyMs: number;
      inputTokens: number;
      outputTokens: number;
      cost: CostBreakdown | null;
      stopReason: string | null;
      text: string;
    }
  | {
      status: "error";
      modelId: string;
      label: string;
      latencyMs: number;
      error: string;
    };

/** Extrae y concatena todos los bloques de texto de la respuesta. */
function extractText(content: Anthropic.ContentBlock[]): string {
  return content
    .filter((block): block is Anthropic.TextBlock => block.type === "text")
    .map((block) => block.text)
    .join("\n");
}

/**
 * Ejecuta la misma auditoría contra un modelo y mide latencia de extremo a
 * extremo. Un fallo aquí NO aborta la comparación: se registra y se sigue.
 */
async function auditWith(
  candidate: ModelCandidate,
  prompt: string,
): Promise<ComparisonResult> {
  const claude = getClaudeClient();
  const startedAt = performance.now();

  try {
    const response = await claude.messages.create({
      model: candidate.id,
      max_tokens: MAX_TOKENS,
      thinking: candidate.thinking,
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: prompt }],
    });

    const latencyMs = performance.now() - startedAt;

    return {
      status: "ok",
      modelId: candidate.id,
      label: candidate.label,
      latencyMs,
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
      cost: estimateCost(candidate.id, {
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
      }),
      stopReason: response.stop_reason,
      text: extractText(response.content),
    };
  } catch (error) {
    return {
      status: "error",
      modelId: candidate.id,
      label: candidate.label,
      latencyMs: performance.now() - startedAt,
      error: describeError(error),
    };
  }
}

/** Costo de UNA auditoría: son fracciones de centavo, hacen falta 6 decimales. */
function usdUnit(amount: number): string {
  return `$${amount.toFixed(6)}`;
}

/** Costo de un LOTE: es dinero real, 2 decimales como cualquier factura. */
function usdBatch(amount: number): string {
  return `$${amount.toFixed(2)}`;
}

/** Imprime la tabla comparativa alineada por columnas. */
function printTable(results: ComparisonResult[]): void {
  const headers = [
    "Modelo",
    "Latencia",
    "Tokens in",
    "Tokens out",
    "Costo/auditoría",
    `Costo/${BATCH_SIZE}`,
    "stop_reason",
  ];
  const widths = [12, 10, 11, 11, 17, 14, 12];

  const row = (cells: string[]): string =>
    cells
      .map((cell, index) => cell.padEnd(widths[index] ?? cell.length))
      .join(" ")
      .trimEnd();

  console.log(`\n${row(headers)}`);
  console.log("─".repeat(widths.reduce((sum, w) => sum + w + 1, 0) - 1));

  for (const result of results) {
    if (result.status === "error") {
      console.log(row([result.label, "—", "—", "—", "—", "—", "ERROR"]));
      continue;
    }

    const perAudit = result.cost ? usdUnit(result.cost.totalUsd) : "desconocido";
    const perBatch = result.cost
      ? usdBatch(result.cost.totalUsd * BATCH_SIZE)
      : "desconocido";

    console.log(
      row([
        result.label,
        `${(result.latencyMs / 1000).toFixed(2)} s`,
        String(result.inputTokens),
        String(result.outputTokens),
        perAudit,
        perBatch,
        result.stopReason ?? "null",
      ]),
    );
  }
}

/** Compara los resultados y explica la decisión de lote. */
function printVerdict(results: ComparisonResult[]): void {
  const ok = results.filter(
    (r): r is Extract<ComparisonResult, { status: "ok" }> =>
      r.status === "ok" && r.cost !== null,
  );

  if (ok.length < 2) {
    console.log(
      "\n⚠️  No hay suficientes modelos con precio conocido para comparar.",
    );
    return;
  }

  const byCost = [...ok].sort(
    (a, b) => (a.cost?.totalUsd ?? 0) - (b.cost?.totalUsd ?? 0),
  );
  const cheapest = byCost[0];
  const priciest = byCost[byCost.length - 1];
  const fastest = [...ok].sort((a, b) => a.latencyMs - b.latencyMs)[0];

  if (!cheapest || !priciest || !fastest) {
    return;
  }

  const costRatio = (priciest.cost?.totalUsd ?? 0) / (cheapest.cost?.totalUsd ?? 1);
  const savedPerBatch =
    ((priciest.cost?.totalUsd ?? 0) - (cheapest.cost?.totalUsd ?? 0)) * BATCH_SIZE;

  console.log(`\n📌 Veredicto para lotes de ${BATCH_SIZE} leads`);
  console.log(
    `   Más barato: ${cheapest.label} — ${priciest.label} cuesta ${costRatio.toFixed(1)}× más (${usdBatch(savedPerBatch)} de diferencia por lote).`,
  );
  console.log(
    `   Más rápido: ${fastest.label} — ${(fastest.latencyMs / 1000).toFixed(2)} s por auditoría; el lote secuencial tardaría ${((fastest.latencyMs * BATCH_SIZE) / 1000 / 60).toFixed(0)} min.`,
  );

  // Las promociones vencen: una decisión de lote debe contemplar la fecha.
  for (const result of ok) {
    if (result.cost?.introApplied) {
      const listPriceCost = result.cost.totalUsd * 1.5;
      console.log(
        `   ⏳ ${result.label} está en precio introductorio hasta ${result.cost.introUntil}. Después, el lote sube a ~${usdBatch(listPriceCost * BATCH_SIZE)}.`,
      );
    }
  }
}

/** Paso 03: corre la misma auditoría en varios modelos y compara costo y latencia. */
export async function runCompare(userPrompt?: string): Promise<void> {
  const prompt = userPrompt?.trim() || DEFAULT_PROMPT;

  console.log(`💬 Auditoría de prueba: ${prompt}`);
  console.log(`⚙️  max_tokens=${MAX_TOKENS}, mismo system prompt para todos\n`);

  const results: ComparisonResult[] = [];

  // Secuencial a propósito: en paralelo las latencias se contaminan entre sí.
  for (const candidate of CANDIDATES) {
    process.stdout.write(`🔧 ${candidate.label} … `);
    const result = await auditWith(candidate, prompt);

    console.log(
      result.status === "ok"
        ? `OK (${(result.latencyMs / 1000).toFixed(2)}s)`
        : `FALLÓ — ${result.error}`,
    );

    results.push(result);
  }

  printTable(results);
  printVerdict(results);

  // Las respuestas completas se guardan en disco para juzgar la calidad.
  const outputDir = path.resolve("output");
  await mkdir(outputDir, { recursive: true });

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outputPath = path.join(outputDir, `compare-${stamp}.json`);

  await writeFile(
    outputPath,
    JSON.stringify({ prompt, maxTokens: MAX_TOKENS, results }, null, 2),
    "utf8",
  );

  console.log(`\n💾 Respuestas completas guardadas en: ${outputPath}`);

  // Vista previa para comparar calidad sin salir de la terminal.
  console.log("\n── Primeras líneas de cada respuesta ──");
  for (const result of results) {
    if (result.status !== "ok") {
      continue;
    }

    const preview = result.text.split("\n").filter(Boolean).slice(0, 3).join("\n   ");
    console.log(`\n▸ ${result.label}\n   ${preview}`);
  }

  if (results.some((r) => r.status === "error")) {
    process.exitCode = 1;
  }
}
