import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { FileEditor } from './FileEditor';

interface Exchange { question: string; answer: string }

export function Chat() {
  const [turns, setTurns] = useState<Exchange[]>([]);
  const [prompt, setPrompt] = useState('');
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const log = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [pending, turns]);

  async function send() {
    const question = prompt.trim();
    if (!question || pending) return;
    setPending(question);
    setError('');
    setPrompt('');
    try {
      const context = turns.slice(-6).map(t => 'User: ' + t.question + '\nAssistant: ' + t.answer).join('\n');
      const { answer } = await api.ask(context ? context.slice(-16000) + '\nUser: ' + question : question);
      setTurns(prev => [...prev, { question, answer }]);
    } catch (e) {
      setPrompt(question);
      setError(e instanceof Error ? e.message : 'Could not get an answer.');
    } finally {
      setPending('');
    }
  }

  return <main className="mx-auto flex h-full w-full max-w-4xl flex-col gap-4 px-6 py-5">
    <header className="flex items-center justify-between">
      <h2 className="font-semibold">Chat &amp; files</h2>
      <button className="text-sm text-neutral-400 hover:text-white" disabled={!!pending}
        onClick={() => { setTurns([]); setError(''); setPrompt(''); }}>New chat</button>
    </header>
    <div ref={log} role="log" className="min-h-0 flex-1 space-y-6 overflow-y-auto">
      {!turns.length && !pending && <div className="mt-[22vh] text-center">
        <h1 className="text-3xl font-semibold tracking-tight">How can I help?</h1>
        <p className="mt-3 text-sm text-neutral-400">Ask a question here, attach files to edit, or choose New Website to start a build.</p>
      </div>}
      {turns.map(({ question, answer }, i) => <article key={i} className="space-y-4 whitespace-pre-wrap break-words">
        <p className="ml-auto w-fit max-w-[85%] rounded-xl bg-neutral-800 px-4 py-3">{question}</p>
        <p className="leading-7">{answer}</p>
      </article>)}
      {pending && <div className="break-words">{pending}<p className="mt-3 animate-pulse text-neutral-400">Waiting for DeepSeek…</p></div>}
    </div>
    {error && <p role="alert" className="text-red-300">{error}</p>}
    <section className="rounded-xl border border-neutral-700 bg-neutral-950 p-4">
      <textarea aria-label="Ask DeepSeek" placeholder="Ask DeepSeek…" value={prompt} disabled={!!pending}
        rows={3} maxLength={15000} onChange={e => setPrompt(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }}
        className="w-full resize-none bg-transparent text-sm outline-none" />
      <div className="flex items-center justify-between">
        <FileEditor />
        <button onClick={send} disabled={!!pending || !prompt.trim()} className="rounded-lg bg-white px-5 py-2 text-sm font-medium text-neutral-900 disabled:opacity-40">Send</button>
      </div>
    </section>
  </main>;
}
