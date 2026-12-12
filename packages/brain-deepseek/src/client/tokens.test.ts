import { describe, expect, it } from 'vitest';
import { checkPromptBudget, countTokens } from './tokens.js';

describe('token counting', () => {
  it('counts real tokens with tiktoken', () => {
    const tokens = countTokens('hello world, this is a tokenization test');
    expect(tokens).toBeGreaterThan(3);
    expect(tokens).toBeLessThan(30);
  });

  it('returns 0 for empty text', () => {
    expect(countTokens('')).toBe(0);
  });
});

describe('checkPromptBudget', () => {
  it('passes within budget and reports overage beyond it', () => {
    const small = checkPromptBudget(['short prompt'], 1000);
    expect(small.ok).toBe(true);
    expect(small.promptTokens).toBeGreaterThan(0);
    const big = checkPromptBudget(['word '.repeat(2000)], 10);
    expect(big.ok).toBe(false);
    expect(big.overBy).toBeGreaterThan(0);
  });
});
