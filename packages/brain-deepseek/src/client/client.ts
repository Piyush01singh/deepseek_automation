import type { BrainConfig } from '../config.js';
import { countTokens, checkPromptBudget } from './tokens.js';
import { toModelKey, type ModelKey } from './models.js';
import type { BrainTransport, SendMessageParams } from './transport.js';
import { PerAccountQueue, withRetries, type JitterOptions } from '../queue/fifo.js';
import { BrainError } from '../errors.js';

export interface BrainSession {
  chatSessionId: string;
  parentMessageId: string | null;
}

export interface TurnOptions {
  model?: ModelKey | string;
  thinkingEnabled?: boolean;
  onChunk?: (kind: 'reasoning' | 'content', text: string) => void;
  accountKey?: string;
}

export interface TurnResult {
  chatSessionId: string;
  parentMessageId: string | null;
  content: string;
  reasoning: string;
  promptTokens: number;
  outputTokens: number;
  model: ModelKey;
  thinkingEnabled: boolean;
}

export type BrainClient = Pick<DeepSeekBrainClient, 'createFreshSession' | 'continueSession' | 'turn'>;

export interface BrainClientOptions {
  config: BrainConfig;
  transport: BrainTransport;
  jitter?: Partial<JitterOptions>;
  accountKey?: string;
}

export class DeepSeekBrainClient {
  private readonly queue: PerAccountQueue;
  private readonly defaultAccountKey: string;

  constructor(private readonly options: BrainClientOptions) {
    this.queue = new PerAccountQueue({
      minMs: options.jitter?.minMs ?? options.config.jitterMinMs,
      maxMs: options.jitter?.maxMs ?? options.config.jitterMaxMs,
      enabled: options.jitter?.enabled ?? options.config.jitterEnabled,
    });
    this.defaultAccountKey = options.accountKey ?? 'default';
  }

  async createFreshSession(): Promise<BrainSession> {
    const { chatSessionId } = await this.options.transport.createSession();
    return { chatSessionId, parentMessageId: null };
  }

  continueSession(chatSessionId: string, parentMessageId: string): BrainSession {
    return { chatSessionId, parentMessageId };
  }

  async turn(session: BrainSession, message: string, turnOptions: TurnOptions = {}): Promise<TurnResult> {
    const model = toModelKey(turnOptions.model);
    const thinkingEnabled = turnOptions.thinkingEnabled ?? false;
    const budget = checkPromptBudget([message], this.options.config.maxContextTokens);
    if (!budget.ok) {
      throw new BrainError(
        'CONTEXT_BUDGET_EXCEEDED',
        `prompt uses ${budget.promptTokens} tokens, over budget by ${budget.overBy}`,
      );
    }

    const accountKey = turnOptions.accountKey ?? this.defaultAccountKey;
    const params: SendMessageParams = {
      chatSessionId: session.chatSessionId,
      parentMessageId: session.parentMessageId,
      message,
      model,
      thinkingEnabled,
      ...(turnOptions.onChunk ? { onChunk: turnOptions.onChunk } : {}),
    };

    return this.queue.enqueue(accountKey, () =>
      withRetries(
        async () => {
          const { accumulator } = await this.options.transport.sendMessage(params);
          if (!accumulator.messageId) {
            throw new BrainError('MISSING_MESSAGE_ID', 'response did not include a message id');
          }
          return {
            chatSessionId: session.chatSessionId,
            parentMessageId: accumulator.messageId,
            content: accumulator.content,
            reasoning: accumulator.reasoning,
            promptTokens: countTokens(message),
            outputTokens: countTokens(accumulator.content) + countTokens(accumulator.reasoning),
            model,
            thinkingEnabled,
          };
        },
        {
          maxRetries: this.options.config.maxRetries,
          baseDelayMs: 500,
          jitter: {
            minMs: this.options.config.jitterMinMs,
            maxMs: this.options.config.jitterMaxMs,
            enabled: this.options.config.jitterEnabled,
          },
        },
      ),
    );
  }
}
