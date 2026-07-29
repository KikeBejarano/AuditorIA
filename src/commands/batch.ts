import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { loadLeads, type Lead } from "../lib/dataset.js";
import { runAuditLoop } from "../agent/audit-loop.js";
import { auditReportSchema, type AuditReport } from "../schemas/audit-report.js";
import { estimateCost } from "../lib/pricing.js";
import { MODEL } from "../lib/claude.js";
import { describeError } from "../lib/errors.js";
import { bold, dim } from "../lib/terminal.js";

/** Estado de cada lead en el resumen. */
type LeadStatus = "AUDITADO" | "SIN_WEB" | "INACCESIBLE" | "YA_AUDITADO" | "ERROR";

interface SummaryRow {
  businessName: string;
  city: string;
  category: string;
  url: string;
  status: LeadStatus;
  overallScore: number | null;
  seo: number | null;
  performance: number | null;
  ux: number | null;
  trust: number | null;
  findings: number | null;
  quickWins: number | null;
  note: string;
}

/** Nombre de archivo estable y legible a partir del negocio. */
function slugify(value: string): string {
  return (
    value
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "") // quita acentos
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "lead"
  );
}

/** Escapa un campo según RFC 4180: comillas, comas y saltos de línea. */
function csvField(value: string | number | null): string {
  if (value === null) {
    return "";
  }

  const text = String(value);

  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toCsv(rows: SummaryRow[]): string {
  const header = [
    "negocio",
    "ciudad",
    "categoria",
    "url",
    "estado",
    "score_global",
    "seo",
    "performance",
    "ux",
    "trust",
    "hallazgos",
    "quick_wins",
    "nota",
  ];

  const lines = rows.map((row) =>
    [
      row.businessName,
      row.city,
      row.category,
      row.url,
      row.status,
      row.overallScore,
      row.seo,
      row.performance,
      row.ux,
      row.trust,
      row.findings,
      row.quickWins,
      row.note,
    ]
      .map(csvField)
      .join(","),
  );

  return [header.join(","), ...lines].join("\n") + "\n";
}

function rowFromReport(lead: Lead, report: AuditReport, status: LeadStatus, note = ""): SummaryRow {
  return {
    businessName: lead.businessName,
    city: lead.city ?? "",
    category: lead.category ?? "",
    url: lead.websiteUrl ?? "",
    status,
    overallScore: report.overall_score,
    seo: report.scores.seo,
    performance: report.scores.performance,
    ux: report.scores.ux,
    trust: report.scores.trust,
    findings: report.findings.length,
    quickWins: report.quick_wins.length,
    note,
  };
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Paso 08: audita en lote un dataset de leads de Apify.
 *
 * Secuencial a propósito: la barra de progreso se lee, el consumo de rate limit
 * es predecible y depurar un lead que falla es trivial.
 */
export async function runBatch(datasetPath?: string): Promise<void> {
  if (!datasetPath?.trim()) {
    console.error("❌ Falta el archivo. Uso: npm run dev -- batch leads-apify.csv");
    process.exitCode = 1;
    return;
  }

  let leads: Lead[];

  try {
    leads = await loadLeads(path.resolve(datasetPath.trim()));
  } catch (error) {
    console.error(`❌ No se pudo leer el dataset: ${describeError(error)}`);
    process.exitCode = 1;
    return;
  }

  if (leads.length === 0) {
    console.error("❌ El dataset no contiene leads.");
    process.exitCode = 1;
    return;
  }

  const outputDir = path.resolve("output");
  await mkdir(outputDir, { recursive: true });

  const conWeb = leads.filter((lead) => lead.websiteUrl !== null).length;
  console.log(
    `📋 ${leads.length} leads · ${conWeb} con web · ${leads.length - conWeb} sin web\n`,
  );

  const rows: SummaryRow[] = [];
  const usage = { inputTokens: 0, outputTokens: 0 };
  const startedAt = performance.now();

  for (const [index, lead] of leads.entries()) {
    const prefijo = `[${index + 1}/${leads.length}] ${lead.businessName}`;

    // Sin web no hay nada que auditar, pero es el lead más valioso del lote.
    if (lead.websiteUrl === null) {
      console.log(`${prefijo} — ${bold("SIN_WEB")} ${dim("(no hay sitio que auditar)")}`);
      rows.push({
        businessName: lead.businessName,
        city: lead.city ?? "",
        category: lead.category ?? "",
        url: "",
        status: "SIN_WEB",
        overallScore: null,
        seo: null,
        performance: null,
        ux: null,
        trust: null,
        findings: null,
        quickWins: null,
        note: "El negocio no tiene sitio web registrado",
      });
      continue;
    }

    const reportPath = path.join(outputDir, `${slugify(lead.businessName)}.json`);

    // Reanudable: un lote de 200 que se corta a mitad no se repaga entero.
    if (await fileExists(reportPath)) {
      try {
        const previo = auditReportSchema.parse(JSON.parse(await readFile(reportPath, "utf8")));
        console.log(`${prefijo} — ${dim("ya auditado")}, score ${previo.overall_score}`);
        rows.push(rowFromReport(lead, previo, "YA_AUDITADO", "Reutilizado de una corrida anterior"));
        continue;
      } catch {
        // Informe corrupto o de un esquema viejo: se vuelve a auditar.
      }
    }

    process.stdout.write(`${prefijo} … `);
    const leadStart = performance.now();

    try {
      let toolCalls = 0;
      const result = await runAuditLoop(lead.websiteUrl, {
        // En lote no se transmite el texto: 20 informes en vivo son ilegibles.
        onProgress: (event) => {
          if (event.type === "tool_end") {
            toolCalls += 1;
          }
        },
      });

      usage.inputTokens += result.usage.inputTokens;
      usage.outputTokens += result.usage.outputTokens;

      const { report } = result;
      await writeFile(reportPath, JSON.stringify(report, null, 2), "utf8");

      const segundos = ((performance.now() - leadStart) / 1000).toFixed(1);

      if (report.unreachable) {
        console.log(`${bold("INACCESIBLE")} ${dim(`(${segundos}s)`)}`);
        rows.push(rowFromReport(lead, report, "INACCESIBLE", "El sitio no respondió"));
      } else {
        console.log(
          `score global ${bold(String(report.overall_score))} ${dim(`· ${report.findings.length} hallazgos · ${toolCalls} descargas · ${segundos}s`)}`,
        );
        rows.push(
          rowFromReport(lead, report, "AUDITADO", report.incomplete ? "Auditoría parcial" : ""),
        );
      }
    } catch (error) {
      // Un lead que revienta no aborta el lote.
      const mensaje = describeError(error);
      console.log(`${bold("ERROR")} ${dim(mensaje)}`);
      rows.push({
        businessName: lead.businessName,
        city: lead.city ?? "",
        category: lead.category ?? "",
        url: lead.websiteUrl,
        status: "ERROR",
        overallScore: null,
        seo: null,
        performance: null,
        ux: null,
        trust: null,
        findings: null,
        quickWins: null,
        note: mensaje,
      });
    }
  }

  const summaryPath = path.join(outputDir, "resumen.csv");
  await writeFile(summaryPath, toCsv(rows), "utf8");

  const totalMin = ((performance.now() - startedAt) / 1000 / 60).toFixed(1);
  const cost = estimateCost(MODEL, usage);
  const auditados = rows.filter((r) => r.status === "AUDITADO");
  const debiles = auditados.filter((r) => (r.overallScore ?? 100) < 50);

  console.log("\n" + "─".repeat(70));
  console.log(
    `✅ ${auditados.length} auditados · ${rows.filter((r) => r.status === "SIN_WEB").length} sin web · ` +
      `${rows.filter((r) => r.status === "INACCESIBLE").length} inaccesibles · ` +
      `${rows.filter((r) => r.status === "ERROR").length} con error`,
  );
  console.log(
    `   ${totalMin} min · ${usage.inputTokens} tokens entrada / ${usage.outputTokens} salida` +
      (cost ? ` · costo ≈ $${cost.totalUsd.toFixed(4)}` : ""),
  );

  // Lo que el usuario realmente busca: a quién llamar mañana.
  const prospectos = rows.filter((r) => r.status === "SIN_WEB" || r.status === "INACCESIBLE").length;
  console.log(
    `\n🎯 ${prospectos + debiles.length} prospectos: ${prospectos} sin web o caída + ${debiles.length} con score < 50`,
  );

  console.log(`\n💾 Informes: ${outputDir}/<negocio>.json`);
  console.log(`   Resumen:  ${summaryPath}`);
}
