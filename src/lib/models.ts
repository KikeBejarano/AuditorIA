/**
 * Catálogo de modelos candidatos para procesar lotes de leads.
 * Cada uno declara su configuración específica porque NO comparten API:
 * los modelos recientes usan "adaptive thinking" y los anteriores el esquema
 * antiguo de presupuesto de tokens.
 */
export interface ModelCandidate {
  id: string;
  label: string;
  /**
   * Config de thinking. Se desactiva en TODOS para que la comparación mida
   * lo mismo: solo el texto de la auditoría, sin razonamiento previo.
   *
   * Verificado contra la API (no supuesto): tanto Haiku 4.5 como Sonnet 5
   * aceptan `{ type: "disabled" }`. Importa porque Sonnet 5 razona por defecto
   * y ese razonamiento consumiría del mismo presupuesto de max_tokens,
   * inflando su costo frente a Haiku sin que la auditoría fuera mejor.
   */
  thinking?: { type: "disabled" };
}

export const CANDIDATES: ModelCandidate[] = [
  {
    id: "claude-haiku-4-5",
    label: "Haiku 4.5",
    thinking: { type: "disabled" },
  },
  {
    id: "claude-sonnet-5",
    label: "Sonnet 5",
    thinking: { type: "disabled" },
  },
];
