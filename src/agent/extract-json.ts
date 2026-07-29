/**
 * Rescate de JSON desde texto libre.
 *
 * Aunque la API garantice la forma con Structured Outputs, este camino sigue
 * siendo necesario: el reintento tras un fallo de validación es texto normal, y
 * los modelos envuelven el JSON en fences ```json con frecuencia.
 */

export type JsonParseResult =
  | { ok: true; value: unknown }
  | { ok: false; error: string };

/**
 * Devuelve el primer objeto JSON balanceado que aparezca en el texto.
 *
 * No se limpian los fences por separado: al buscar llaves balanceadas, todo lo
 * que rodea al objeto (fences, prosa introductoria, comentarios finales) se
 * ignora solo. Se respetan las llaves que estén dentro de cadenas.
 */
export function extractJsonObjects(raw: string): string[] {
  const candidates: string[] = [];

  for (let start = raw.indexOf("{"); start !== -1; start = raw.indexOf("{", start + 1)) {
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = start; i < raw.length; i += 1) {
      const char = raw[i];

      if (escaped) {
        escaped = false;
        continue;
      }

      if (char === "\\") {
        escaped = true;
        continue;
      }

      if (char === '"') {
        inString = !inString;
        continue;
      }

      if (inString) {
        continue;
      }

      if (char === "{") {
        depth += 1;
      } else if (char === "}") {
        depth -= 1;

        if (depth === 0) {
          candidates.push(raw.slice(start, i + 1));
          break;
        }
      }
    }

    // Con el primer objeto balanceado suele bastar; guardamos algunos por si el
    // texto empieza con una llave suelta que no forma un objeto válido.
    if (candidates.length >= 3) {
      break;
    }
  }

  return candidates;
}

/**
 * Extrae y parsea el JSON del texto del modelo.
 * El `JSON.parse` va dentro de try/catch: un JSON truncado o con una coma de
 * más no debe derribar el proceso.
 */
export function parseJsonFromText(raw: string): JsonParseResult {
  const candidates = extractJsonObjects(raw);

  if (candidates.length === 0) {
    return {
      ok: false,
      error: "No se encontró ningún objeto JSON en la respuesta del modelo.",
    };
  }

  let lastError = "";

  for (const candidate of candidates) {
    try {
      return { ok: true, value: JSON.parse(candidate) };
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }

  return { ok: false, error: `JSON inválido: ${lastError}` };
}
