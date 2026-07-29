import Anthropic from "@anthropic-ai/sdk";
import { MODEL, SYSTEM_PROMPT, getClaudeClient } from "../lib/claude.js";
import { describeError } from "../lib/errors.js";

/** Pregunta de prueba por defecto: verifica que el system prompt gobierne la respuesta. */
const DEFAULT_PROMPT =
  "¿Qué evaluarías primero en la web de una panadería en Maracaibo?";

/**
 * Extrae el texto de la respuesta recorriendo TODOS los bloques de tipo "text".
 * `content` es una unión discriminada: nunca asumimos que content[0] es texto,
 * y puede haber más de un bloque, así que los concatenamos.
 */
function extractText(content: Anthropic.ContentBlock[]): string {
  return content
    .filter((block): block is Anthropic.TextBlock => block.type === "text")
    .map((block) => block.text)
    .join("\n");
}

/**
 * Paso 02: primer request real contra la API con `messages.create`.
 * Sin streaming, sin tools, sin JSON estructurado.
 */
export async function runTestRequest(userPrompt?: string): Promise<void> {
  const prompt = userPrompt?.trim() || DEFAULT_PROMPT;

  try {
    const claude = getClaudeClient();

    console.log(`💬 Pregunta: ${prompt}\n`);

    const response = await claude.messages.create({
      model: MODEL,
      max_tokens: 1024,
      // Sonnet 5 activa "adaptive thinking" por defecto: lo desactivamos para
      // que los 1024 tokens sean todos de respuesta visible en este paso mínimo.
      thinking: { type: "disabled" },
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: prompt }],
    });

    console.log(`✅ Conectado — modelo: ${response.model}`);
    console.log(
      `📊 Tokens: ${response.usage.input_tokens} entrada / ${response.usage.output_tokens} salida | stop_reason: ${response.stop_reason}`,
    );

    // Respuesta truncada: es una advertencia, no un error.
    if (response.stop_reason === "max_tokens") {
      console.warn(
        "⚠️  Respuesta truncada por max_tokens: sube el límite si necesitas más texto.",
      );
    }

    // El modelo puede declinar por seguridad; content llega vacío o parcial.
    if (response.stop_reason === "refusal") {
      console.warn("⚠️  El modelo declinó responder a esta petición.");
    }

    console.log("\n[Respuesta del auditor]");
    console.log(extractText(response.content));
  } catch (error) {
    console.error(`❌ ${describeError(error)}`);
    process.exitCode = 1;
  }
}
