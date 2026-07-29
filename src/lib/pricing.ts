/**
 * Precios públicos de la API de Anthropic, en USD por millón de tokens.
 * Se actualizan a mano: son datos externos, no los inventa el código.
 */
export interface ModelPricing {
  inputPerMillion: number;
  outputPerMillion: number;
  /** Precio promocional vigente hasta una fecha (ISO). */
  intro?: {
    inputPerMillion: number;
    outputPerMillion: number;
    /** Último día en que aplica el precio introductorio, inclusive. */
    until: string;
  };
}

export const PRICING: Record<string, ModelPricing> = {
  "claude-haiku-4-5": {
    inputPerMillion: 1.0,
    outputPerMillion: 5.0,
  },
  "claude-sonnet-5": {
    inputPerMillion: 3.0,
    outputPerMillion: 15.0,
    intro: {
      inputPerMillion: 2.0,
      outputPerMillion: 10.0,
      until: "2026-08-31",
    },
  },
};

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface CostBreakdown {
  inputUsd: number;
  outputUsd: number;
  totalUsd: number;
  /** true si se aplicó el precio promocional en lugar del de lista. */
  introApplied: boolean;
  /** Fecha en que vence la promoción, si se aplicó. */
  introUntil?: string;
}

/**
 * Calcula el costo estimado de una llamada.
 * Devuelve null si el modelo no está en la tabla: preferimos declarar
 * "precio desconocido" antes que mostrar un número inventado.
 */
export function estimateCost(
  modelId: string,
  usage: TokenUsage,
  at: Date = new Date(),
): CostBreakdown | null {
  const pricing = PRICING[modelId];

  if (!pricing) {
    return null;
  }

  // La promoción aplica mientras la fecha actual no supere el último día válido.
  const introActive =
    pricing.intro !== undefined &&
    at.toISOString().slice(0, 10) <= pricing.intro.until;

  const rates =
    introActive && pricing.intro !== undefined ? pricing.intro : pricing;

  const inputUsd = (usage.inputTokens / 1_000_000) * rates.inputPerMillion;
  const outputUsd = (usage.outputTokens / 1_000_000) * rates.outputPerMillion;

  return {
    inputUsd,
    outputUsd,
    totalUsd: inputUsd + outputUsd,
    introApplied: introActive,
    ...(introActive && pricing.intro !== undefined
      ? { introUntil: pricing.intro.until }
      : {}),
  };
}
