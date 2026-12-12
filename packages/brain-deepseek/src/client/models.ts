export const MODELS = ['deepseek-v4-flash', 'deepseek-v4-pro'] as const;
export type ModelKey = (typeof MODELS)[number];

export type DeepSeekModelMode = 'default' | 'expert';

export const MODEL_TO_MODE: Record<ModelKey, DeepSeekModelMode> = {
  'deepseek-v4-flash': 'default',
  'deepseek-v4-pro': 'expert',
};

export function isModelKey(value: string): value is ModelKey {
  return (MODELS as readonly string[]).includes(value);
}

export function toModelKey(value: string | undefined): ModelKey {
  if (value && isModelKey(value)) return value;
  return 'deepseek-v4-flash';
}

export function modelMode(key: ModelKey): DeepSeekModelMode {
  return MODEL_TO_MODE[key];
}
