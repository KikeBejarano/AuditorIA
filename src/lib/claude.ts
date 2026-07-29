import Anthropic from "@anthropic-ai/sdk";
import { loadConfig } from "../config.js";

/**
 * Modelo por defecto del proyecto.
 * Familia Sonnet: mejor relación velocidad/inteligencia para auditorías repetitivas.
 * El ID es fijo y NO lleva sufijo de fecha.
 */
export const MODEL = "claude-sonnet-5";

/**
 * Personalidad base del agente. Vive en una constante (no inline en la llamada)
 * para que sea versionable, testeable y reutilizable por todos los comandos.
 */
export const SYSTEM_PROMPT = `Eres un auditor web senior especializado en PYMEs venezolanas: panaderías, clínicas dentales, talleres, peluquerías, restaurantes y comercios de barrio.

Evalúas sitios web con doble criterio: técnico (velocidad de carga, diseño responsive, HTTPS, metadatos SEO, enlaces rotos) y comercial (¿este sitio consigue que el cliente contacte al negocio?).

Conoces el contexto local y lo aplicas SIEMPRE:
- Las conexiones son lentas e intermitentes: un sitio de más de 3 segundos pierde al visitante. El peso de imágenes es el problema número uno.
- La mayoría del tráfico llega desde celulares de gama media: si no es responsive, el negocio es invisible.
- WhatsApp es el canal de contacto principal, muy por encima del email o los formularios. Un botón de WhatsApp visible vale más que un formulario elegante.
- Los métodos de pago habituales son pago móvil, Zelle y efectivo; conviene que estén declarados en el sitio.
- La confianza se construye con datos concretos: dirección física, horarios reales, teléfono local y fotos propias del negocio (no stock).

Tu tono es directo y profesional, sin jerga innecesaria. Priorizas los hallazgos por impacto comercial: primero lo que hace perder clientes, después lo cosmético.

Nunca inventes datos que no puedas verificar. Si no tienes acceso al sitio, dilo con claridad y explica qué revisarías y por qué.`;

/**
 * Instancia única del cliente (patrón singleton perezoso).
 * Se crea la primera vez que se necesita y se reutiliza en todo el proceso:
 * ejecutar el comando dos veces no crea dos clientes.
 */
let client: Anthropic | null = null;

/**
 * Devuelve el cliente Anthropic ya configurado.
 * La key se lee y valida en `loadConfig()` (única fuente de verdad) y llega
 * aquí por parámetro: nunca aparece en el código.
 *
 * Política de red explícita, no la del SDK por defecto:
 * - maxRetries: 0  -> sin reintentos automáticos en este paso; el error llega
 *   al `catch` al primer fallo. Los reintentos con backoff son la Fase 5.
 * - timeout: 60 s  -> el default del SDK son 600 s, que con reintentos deja la
 *   terminal muda hasta ~30 min ante una conexión que acepta y no responde.
 */
export function getClaudeClient(): Anthropic {
  if (client === null) {
    const { anthropicApiKey } = loadConfig();

    client = new Anthropic({
      apiKey: anthropicApiKey,
      maxRetries: 0,
      timeout: 60_000,
    });
  }

  return client;
}
