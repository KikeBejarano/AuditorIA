import { fetchWebsite, formatToolResult } from "../tools/fetch-website.js";

/**
 * Paso 04: ejercita la tool `fetch_website` sin agente ni modelo.
 * Sirve para verificar la herramienta por separado antes de dársela a Claude.
 */
export async function runFetch(url?: string): Promise<void> {
  if (!url?.trim()) {
    console.error("❌ Falta la URL. Uso: npm run dev -- fetch https://ejemplo.com");
    process.exitCode = 1;
    return;
  }

  const startedAt = performance.now();
  const result = await fetchWebsite({ url: url.trim() });
  const totalMs = performance.now() - startedAt;

  if (!result.ok) {
    // Así es exactamente como lo verá el modelo en un tool_result con is_error.
    console.error(`❌ [${result.reason}] ${result.error}`);
    console.error(`   (${Math.round(totalMs)} ms)`);
    process.exitCode = 1;
    return;
  }

  console.log(`✅ ${result.finalUrl}`);
  console.log(`   HTTP ${result.status} · ${Math.round(result.responseTimeMs)} ms · ${(result.htmlBytes / 1024).toFixed(1)} KB de HTML`);
  console.log(`   Título: ${result.title ?? "(sin <title>)"}`);
  console.log(`   Texto limpio: ${result.text.length} caracteres${result.truncated ? " (TRUNCADO)" : ""}`);

  if (result.redirects > 0) {
    console.log(`   Redirecciones: ${result.redirects}${result.domainChanged ? " ⚠️  el dominio final es distinto al pedido" : ""}`);
  }

  console.log("\n── Primeras 15 líneas del texto extraído ──");
  console.log(result.text.split("\n").slice(0, 15).join("\n"));

  console.log("\n── Cabecera del tool_result que recibiría el modelo ──");
  console.log(formatToolResult(result).split("\n").slice(0, 12).join("\n"));
}
