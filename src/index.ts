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
  // Ejemplos ejecutables en vez de marcadores: al copiar `<url>` o `[texto]`,
  // el shell los interpreta como redirección y patrón de archivos, y falla.
  console.log("Comandos (copia y pega tal cual):\n");
  console.log("  npm run dev -- check");
  console.log("      Verifica que .env esté bien configurado\n");
  console.log("  npm run dev -- test");
  console.log("      Un request suelto a la API, sin herramientas\n");
  console.log("  npm run dev -- compare");
  console.log("      Compara costo y latencia entre Haiku 4.5 y Sonnet 5\n");
  console.log("  npm run dev -- fetch https://www.iana.org");
  console.log("      Descarga y limpia una página, sin llamar al modelo\n");
  console.log("  npm run dev -- audit https://www.iana.org");
  console.log("      Audita un sitio y entrega el informe JSON\n");
  console.log("  npm run dev -- batch examples/leads-demo.csv");
  console.log("      Audita un dataset completo de leads");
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
