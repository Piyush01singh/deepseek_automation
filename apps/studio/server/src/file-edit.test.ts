import { expect, it, vi } from 'vitest';
import { ask } from './assistant.js';
import { editFiles } from './file-edit.js';

vi.mock('./assistant.js', () => ({ ask: vi.fn() }));

const request = {
  files: [{ name: 'a.txt', content: 'a' }, { name: 'b.txt', content: 'b' }],
  instruction: 'Capitalize both',
};

it('matches edits to their original tabs even when DeepSeek reverses the order', async () => {
  vi.mocked(ask).mockResolvedValueOnce('{"files":[{"id":1,"content":"B"},{"id":0,"content":"A"}]}');
  await expect(editFiles(request)).resolves.toEqual(['A', 'B']);
});

it.each(['{"files":[]}', '{"files":[{"id":1,"content":"A"},{"id":1,"content":"B"}]}', '{"files":'])
  ('rejects partial or ambiguous edits without changing the originals (%s)', async reply => {
    vi.mocked(ask).mockResolvedValueOnce(reply);
    await expect(editFiles(request)).rejects.toThrow(/No changes applied/);
    expect(request.files.map(f => f.content)).toEqual(['a', 'b']);
  });
