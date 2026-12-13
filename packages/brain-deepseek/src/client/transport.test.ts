import { describe, expect, it, vi } from 'vitest';
import { PlaywrightTransport } from './transport.js';
import { UpstreamError } from '../errors.js';

function pageWithCreateResponse(response: { status: number; sessionId: string | null; body: string }) {
  return {
    evaluate: vi.fn().mockResolvedValue(response),
  };
}

describe('PlaywrightTransport.createSession', () => {
  it('returns the chat session id on success', async () => {
    const page = pageWithCreateResponse({ status: 200, sessionId: 'cs-123', body: '{"data":{}}' });
    const transport = new PlaywrightTransport(page as never);
    const { chatSessionId } = await transport.createSession();
    expect(chatSessionId).toBe('cs-123');
  });

  it('includes the response body in the error so auth failures are diagnosable', async () => {
    const page = pageWithCreateResponse({
      status: 200,
      sessionId: null,
      body: '{"code":40003,"msg":"INVALID_TOKEN","data":null,"toast":{"content":"You have signed out"}}',
    });
    const transport = new PlaywrightTransport(page as never);
    const error = await transport.createSession().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UpstreamError);
    expect((error as Error).message).toContain('INVALID_TOKEN');
    expect((error as Error).message).toContain('You have signed out');
  });
});
