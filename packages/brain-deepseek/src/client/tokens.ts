import { encodingForModel, type Tiktoken } from 'js-tiktoken';

let encoder: Tiktoken | null = null;

function getEncoder(): Tiktoken | null {
  if (encoder) return encoder;
  try {
    encoder = encodingForModel('gpt-4o');
    return encoder;
  } catch {
    return null;
  }
}

export function countTokens(text: string): number {
  if (text.length === 0) return 0;
  const enc = getEncoder();
  if (enc) return enc.encode(text).length;
  return Math.ceil(text.length / 4);
}

export interface TokenBudgetCheck {
  ok: boolean;
  promptTokens: number;
  maxContextTokens: number;
  overBy: number;
}

export function checkPromptBudget(messages: string[], maxContextTokens: number): TokenBudgetCheck {
  const promptTokens = messages.reduce((sum, m) => sum + countTokens(m), 0);
  return {
    ok: promptTokens <= maxContextTokens,
    promptTokens,
    maxContextTokens,
    overBy: Math.max(promptTokens - maxContextTokens, 0),
  };
}

export function estimateCompletionBudget(responseTokens: number): number {
  return responseTokens;
}
