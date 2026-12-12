import { Sparkles } from 'lucide-react';

export default function Home() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 text-slate-100">
      <section className="mx-auto max-w-2xl px-6 py-24 text-center">
        <h1 className="flex items-center justify-center gap-3 text-4xl font-bold tracking-tight">
          <Sparkles className="h-8 w-8 text-indigo-400" aria-hidden="true" />
          Generated Site
        </h1>
        <p className="mt-4 text-lg text-slate-400">
          This starter is pre-wired with Next.js App Router, TypeScript, Tailwind CSS, and Lucide icons.
        </p>
      </section>
    </main>
  );
}
