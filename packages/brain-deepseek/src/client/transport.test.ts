import { describe, expect, it, vi } from 'vitest';
import { PlaywrightTransport, checkCompletionResponse } from './transport.js';
import { UpstreamError } from '../errors.js';

function pageWithCreateResponse(response: { status: number; sessionId: string | null; body: string }) {
  return {
    evaluate: vi.fn().mockResolvedValue(response),
  };
}

describe('PlaywrightTransport.createSession', () => {
  it('explains verification and version errors inside successful HTTP responses', () => {
    expect(() => checkCompletionResponse('{"code":40303,"msg":"CHALLENGE_REQUIRED"}')).toThrow(/brain:verify/);
    expect(() => checkCompletionResponse('{"code":40005,"msg":"CLIENT_VERSION_TOO_LOW"}')).toThrow(/CLIENT_VERSION_TOO_LOW/);
    expect(() => checkCompletionResponse('event: ready\ndata: {"response_message_id":2}')).not.toThrow();
  });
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
