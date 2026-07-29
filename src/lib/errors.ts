import Anthropic from "@anthropic-ai/sdk";

/**
 * Traduce el error del SDK a un mensaje accionable en español.
 * Vive aquí (y no en un comando) porque lo usan todos los comandos.
 */
export function describeError(error: unknown): string {
  // El orden importa: de la clase más específica a la más general.
  if (error instanceof Anthropic.AuthenticationError) {
    return "Error de autenticación (401): la API key no es válida. Verifícala en console.anthropic.com.";
  }

  if (error instanceof Anthropic.RateLimitError) {
    return "Límite de peticiones alcanzado (429): espera unos segundos y reintenta.";
  }

  // APIConnectionError (incluye timeouts) es subclase de APIError en TypeScript:
  // hay que comprobarlo ANTES para no capturarlo como error genérico.
  if (error instanceof Anthropic.APIConnectionError) {
    return "Error de red o timeout: no se pudo contactar la API. Revisa tu conexión y reintenta.";
  }

  if (error instanceof Anthropic.APIError) {
    return `Error de la API (${error.status ?? "sin código"}): ${error.message}`;
  }

  return error instanceof Error ? error.message : String(error);
}
