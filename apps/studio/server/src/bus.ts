import type { SseEvent } from '@deepseek-automation/shared';

type Subscriber = (event: SseEvent) => void;

export class EventBus {
  private readonly history = new Map<string, SseEvent[]>();
  private readonly subscribers = new Map<string, Set<Subscriber>>();
  private readonly maxHistory: number;

  constructor(maxHistory = 2000) {
    this.maxHistory = maxHistory;
  }

  publish(projectId: string, event: SseEvent): void {
    const list = this.history.get(projectId) ?? [];
    list.push(event);
    if (list.length > this.maxHistory) list.splice(0, list.length - this.maxHistory);
    this.history.set(projectId, list);
    for (const subscriber of this.subscribers.get(projectId) ?? []) {
      try {
        subscriber(event);
      } catch {
        // a dead SSE connection must never break the pipeline
      }
    }
  }

  subscribe(projectId: string, subscriber: Subscriber): () => void {
    const set = this.subscribers.get(projectId) ?? new Set<Subscriber>();
    set.add(subscriber);
    this.subscribers.set(projectId, set);
    return () => {
      set.delete(subscriber);
    };
  }

  historyFor(projectId: string): SseEvent[] {
    return [...(this.history.get(projectId) ?? [])];
  }

  clear(projectId: string): void {
    this.history.delete(projectId);
    this.subscribers.delete(projectId);
  }
}
