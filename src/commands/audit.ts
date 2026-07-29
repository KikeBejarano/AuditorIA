import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { runAuditLoop, type ProgressEvent } from "../agent/audit-loop.js";
import { estimateCost } from "../lib/pricing.js";
import { MODEL } from "../lib/claude.js";
import { describeError } from "../lib/errors.js";
import { bold, cyan, dim } from "../lib/terminal.js";

/** Nombre de archivo estable a partir del dominio auditado. */
function slugify(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "").replace(/[^a-z0-9.-]/gi, "-");
  } catch {
    return "auditoria";
  }
}

/**
 * Renderiza el progreso en vivo.
 *
 * Mantiene estado (`modo`) porque los deltas llegan sueltos: hay que saber si
 * estamos en medio de un bloque de razonamiento, de texto o esperando una tool
 * para insertar los saltos de línea en el sitio correcto y no pegar todo.
 */
let modo: "nada" | "razonando" | "escribiendo" | "informe" = "nada";

function cerrarBloque(): void {
  if (modo !== "nada") {
    process.stdout.write("\n");
    modo = "nada";
  }
}

function printProgress(event: ProgressEvent): void {
  switch (event.type) {
    case "thinking_delta":
      if (modo !== "razonando") {
        cerrarBloque();
        process.stdout.write(dim("💭 "));
        modo = "razonando";
      }
      process.stdout.write(dim(event.delta));
      break;

    case "text_delta":
      if (modo !== "escribiendo") {
        cerrarBloque();
        modo = "escribiendo";
      }
      process.stdout.write(event.delta);
      break;

    case "report_delta":
      if (modo !== "informe") {
        cerrarBloque();
        console.log(bold("── Generando informe ──"));
        modo = "informe";
      }
      process.stdout.write(cyan(event.delta));
      break;

    case "turn_end":
      cerrarBloque();
      break;

    case "tool_start": {
      cerrarBloque();
      const url =
        typeof event.input === "object" &&
        event.input !== null &&
        "url" in event.input
          ? String((event.input as { url: unknown }).url)
          : "";
      process.stdout.write(`🔧 ${event.name}(${url}) … `);
      break;
    }

    case "tool_end":
      console.log(
        `${event.isError ? "ERROR" : "OK"} (${(event.ms / 1000).toFixed(1)}s) — ${event.summary}`,
      );
      break;

    case "text":
      // El texto ya se pintó token a token durante el streaming.
      break;

    case "retry":
      cerrarBloque();
      console.log(
        `⏳ Reintento ${event.attempt} tras ${event.reason}: esperando ${(event.delayMs / 1000).toFixed(1)}s`,
      );
      break;

    case "notice":
      cerrarBloque();
      console.log(`⚠️  ${event.message}`);
      break;

    case "iteration":
      // Silencioso: el detalle útil son las tools, no el número de vuelta.
      break;
  }
}

/** Paso 06: audita un sitio y entrega el informe como JSON validado. */
export async function runAudit(url?: string): Promise<void> {
  if (!url?.trim()) {
    console.error("❌ Falta la URL. Uso: npm run dev -- audit https://ejemplo.com");
    process.exitCode = 1;
    return;
  }

  const target = url.trim();

  try {
    new URL(target);
  } catch {
    console.error(`❌ URL mal formada: "${target}". Incluye el protocolo, por ejemplo https://ejemplo.com`);
    process.exitCode = 1;
    return;
  }

  console.log(`🔍 Auditando ${target}\n`);

  try {
    const startedAt = performance.now();
    const result = await runAuditLoop(target, { onProgress: printProgress });
    const totalMs = performance.now() - startedAt;

    const { report } = result;
    const cost = estimateCost(MODEL, {
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
    });

    console.log("─".repeat(70));
    console.log(
      `📊 ${report.overall_score}/100 global · seo ${report.scores.seo} · perf ${report.scores.performance} · ux ${report.scores.ux} · trust ${report.scores.trust}`,
    );
    console.log(
      `   ${report.findings.length} hallazgos · ${report.quick_wins.length} quick wins · ${result.toolCalls} llamadas a tools · ${(totalMs / 1000).toFixed(1)}s`,
    );
    console.log(
      `   Tokens: ${result.usage.inputTokens} entrada / ${result.usage.outputTokens} salida` +
        (cost ? ` · costo ≈ $${cost.totalUsd.toFixed(4)}` : ""),
    );

    if (result.reportRetried) {
      console.log("   ↻ El informe necesitó un reintento de validación.");
    }

    if (result.reportFallbackReason === "unreachable") {
      console.log("   ⚙️  Informe construido en código: no había sitio que auditar.");
    } else if (result.reportFallbackReason === "validation_failed") {
      console.log("   ⚠️  El modelo no produjo un JSON válido en dos intentos; se usó el informe de respaldo.");
    }

    console.log(`\n${bold("── Informe JSON validado ──")}`);
    console.log(JSON.stringify(report, null, 2));

    const outputDir = path.resolve("output");
    await mkdir(outputDir, { recursive: true });
    const outputPath = path.join(outputDir, `${slugify(target)}.json`);
    await writeFile(outputPath, JSON.stringify(report, null, 2), "utf8");
    console.log(`\n💾 Guardado en: ${outputPath}`);

    if (report.incomplete || report.unreachable) {
      console.warn(
        `\n⚠️  ${report.unreachable ? "Sitio inaccesible" : "Auditoría incompleta"} (${result.stoppedBecause}).`,
      );
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(`\n❌ ${describeError(error)}`);
    process.exitCode = 1;
  }
}
