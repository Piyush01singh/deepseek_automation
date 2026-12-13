import { useRef, useState } from 'react';
import { api } from '../api';

type SavePicker = (options: { suggestedName: string }) => Promise<FileSystemFileHandle>;

export function FileEditor() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [files, setFiles] = useState<Array<{ name: string; original: string; draft: string }>>([]);
  const [index, setIndex] = useState(0);
  const { name, original, draft } = files[index] ?? { name: '', original: '', draft: '' };
  function setDraft(text: string) {
    setFiles(prev => prev.map((file, i) => i === index ? { ...file, draft: text } : file));
    setMessage('');
  }
  const [instruction, setInstruction] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const picker = (window as Window & { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
  const button = 'rounded-md border border-neutral-700 px-3 py-2 hover:bg-neutral-800 disabled:opacity-40';

  async function attach(selected: File[]) {
    setMessage('');
    setFiles([]);
    setIndex(0);
    setInstruction('');
    dialog.current?.showModal();
    try {
      if (selected.length > 12 || selected.reduce((n, f) => n + f.size, 0) > 32768) throw new Error();
      const loaded = await Promise.all(selected.map(async file => {
        const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
        if (text.includes('\0')) throw new Error();
        return { name: file.name, original: text, draft: text };
      }));
      setFiles(loaded);
    } catch {
      setMessage('Choose up to 12 UTF-8 text or source files totaling 32 KiB.');
    }
  }

  async function edit() {
    setBusy(true);
    setMessage('Waiting for DeepSeek…');
    try {
      const { contents } = await api.editFiles(files.map(f => ({ name: f.name, content: f.draft })), instruction);
      const changed = files.filter((f, i) => f.draft !== contents[i]).length;
      setFiles(files.map((f, i) => ({ ...f, draft: contents[i]! })));
      setInstruction('');
      setMessage(changed ? 'Review each changed draft and save it separately.' : 'No changes returned.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Edit failed');
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    try {
      if (picker) {
        const handle = await picker.call(window, { suggestedName: name });
        const stream = await handle.createWritable();
        await stream.write(draft);
        await stream.close();
        setMessage('Saved ' + handle.name);
      } else {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([draft], { type: 'text/plain' }));
        link.download = name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setMessage('Could not save the file.');
    }
  }

  return <>
    <label className="mb-2 inline-block cursor-pointer text-xs font-medium text-blue-300 hover:underline focus-within:underline">
      + Attach files to edit
      <input className="sr-only" type="file" multiple onChange={e => {
        const selected = Array.from(e.target.files ?? []);
        e.target.value = '';
        if (selected.length) void attach(selected);
      }} />
    </label>
    <dialog ref={dialog} aria-label="Edit file" onCancel={e => { if (busy) e.preventDefault(); }}
      className="m-auto w-[92vw] max-w-5xl rounded-xl border border-neutral-700 bg-neutral-950 p-5 text-sm text-neutral-200 backdrop:bg-black/70">
      <div className="flex items-center justify-between gap-4">
        <h2 className="truncate font-semibold">{name || 'Attach file'}</h2>
        <button className={button} disabled={busy} onClick={() => dialog.current?.close()}>Close</button>
      </div>
      {name && <>
        {files.length > 1 && <div className="mt-3 flex flex-wrap gap-2">
          {files.map((file, i) => <button key={i} className={button + (index === i ? ' bg-blue-900' : '')}
            aria-pressed={index === i} onClick={() => setIndex(i)}>
            {file.name}{file.draft !== file.original ? ' �' : ''}
          </button>)}
        </div>}
        <div className="my-4 grid grid-cols-2 gap-3">
          {['Original', 'Draft'].map((label, i) => <label key={label}>{label}
            <textarea className="mt-1 block h-[42vh] w-full resize-none rounded bg-neutral-900 p-3 font-mono text-xs"
              spellCheck={false} readOnly={!i || busy} value={i ? draft : original}
              onChange={e => setDraft(e.target.value)} />
          </label>)}
        </div>
        <p className="mb-2 text-xs text-neutral-400">Requesting an edit sends all attached filenames, drafts and instructions to DeepSeek. Your original stays unchanged until you save over it.</p>
        <textarea aria-label="Edit instructions" maxLength={4000} disabled={busy} value={instruction}
          onChange={e => setInstruction(e.target.value)} placeholder="What should change?"
          className="w-full rounded bg-neutral-900 p-3" />
        <div className="mt-3 flex gap-2">
          <button className="rounded-md bg-white px-3 text-neutral-950 disabled:opacity-40" disabled={busy || !instruction.trim()} onClick={edit}>Request edit</button>
          <button className={button} disabled={busy} onClick={() => setDraft(original)}>Reset draft</button>
          <button className={button + ' ml-auto'} disabled={busy} onClick={save}>{picker ? 'Save as…' : 'Download'}</button>
        </div>
      </>}
      <p role="status" className="mt-2 text-xs text-blue-300">{message}</p>
    </dialog>
  </>;
}
