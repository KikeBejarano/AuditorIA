import { loadConfig } from "./config.js";
import { runTestRequest } from "./commands/test-request.js";
import { runCompare } from "./commands/compare.js";
import { runFetch } from "./commands/fetch.js";
import { runAudit } from "./commands/audit.js";
import { runBatch } from "./commands/batch.js";

/** Ayuda de la CLI. Crecerá con los comandos audit, pitch y batch. */
function printUsage(): void {
  console.log("AuditorIA — CLI de auditoría web con Claude\n");
  // Todavía no hay binario `auditoria`: el paquete no declara `bin` ni emite
  // JS. Mostramos la invocación que realmente funciona hoy.
  console.log("Uso:");
  console.log("  npm run dev -- check            Verifica el setup (.env cargado)");
  console.log("  npm run dev -- test [pregunta]  Primer request a la API (Paso 02)");
  console.log("  npm run dev -- compare [audit]  Compara costo y latencia entre modelos (Paso 03)");
  console.log("  npm run dev -- fetch <url>      Prueba la tool fetch_website aislada (Paso 04)");
  console.log("  npm run dev -- audit <url>      Audita un sitio con el agent loop (Paso 05)");
  console.log("  npm run dev -- batch <archivo>  Audita un dataset de leads de Apify (Paso 08)");
}

/**
 * Punto de entrada de la CLI.
 * Despacho manual de comandos: `commander` entrará cuando haya flags y
 * argumentos con validación (Fase 1 del plan: audit / pitch / batch).
 */
async function main(): Promise<void> {
  const [, , command, ...rest] = process.argv;

  switch (command) {
    case "check": {
      try {
        const config = loadConfig();
        // Enmascaramos la key: confirmamos que cargó sin exponerla en pantalla.
        const masked = `${config.anthropicApiKey.slice(0, 7)}…(${config.anthropicApiKey.length} chars)`;
        console.log("✅ AuditorIA — setup OK");
        console.log(`   API key cargada desde .env: ${masked}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`❌ ${message}`);
        process.exitCode = 1;
      }
      break;
    }

    case "test":
      await runTestRequest(rest.join(" "));
      break;

    case "compare":
      await runCompare(rest.join(" "));
      break;

    case "fetch":
      await runFetch(rest.join(" "));
      break;

    case "audit":
      await runAudit(rest.join(" "));
      break;

    case "batch":
      await runBatch(rest.join(" "));
      break;

    default:
      printUsage();
      if (command !== undefined) {
        console.error(`\n❌ Comando desconocido: ${command}`);
        process.exitCode = 1;
      }
  }
}

await main();
