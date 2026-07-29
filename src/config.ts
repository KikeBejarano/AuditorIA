import "dotenv/config";

/**
 * Carga y valida la configuración desde variables de entorno.
 * La API key vive en `.env` (nunca hardcodeada en el código).
 */
export interface AppConfig {
  anthropicApiKey: string;
}

/** Valor de ejemplo que trae `.env.example`: nunca es una key válida. */
const PLACEHOLDER_API_KEY = "sk-ant-tu-api-key-aqui";

/**
 * Única fuente de verdad para leer y validar la configuración.
 * Lanza un error claro y accionable en vez de fallar más adelante con un 401.
 */
export function loadConfig(): AppConfig {
  const anthropicApiKey = process.env.ANTHROPIC_API_KEY?.trim();

  if (!anthropicApiKey) {
    throw new Error(
      "Falta ANTHROPIC_API_KEY. Copia .env.example a .env y pega tu API key.",
    );
  }

  // Sin esto, `check` daría luz verde con el placeholder sin sustituir
  // y el fallo real aparecería después como un 401 confuso.
  if (anthropicApiKey === PLACEHOLDER_API_KEY) {
    throw new Error(
      "ANTHROPIC_API_KEY sigue siendo el valor de ejemplo: pega tu key real en .env.",
    );
  }

  return { anthropicApiKey };
}
