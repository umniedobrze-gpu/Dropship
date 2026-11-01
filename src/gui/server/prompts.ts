import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { paths } from '../../core/paths.js';
import { writeFileAtomic, readJson, writeJsonAtomic } from '../../core/fsutil.js';

export const ROLE_FILES: Record<string, { label: string; files: string[] }> = {
  writer: { label: 'Autor skryptów', files: ['script-writer.system.md', 'script-writer.user.md'] },
  validator: { label: 'Walidator', files: ['script-validator.system.md', 'script-validator.user.md'] },
  viral: { label: 'Redaktor viralowy', files: ['script-viral.system.md', 'script-viral.user.md'] },
  editor: { label: 'Montażysta', files: ['video-editor.system.md', 'video-editor.user.md'] },
  captions: { label: 'Opisy i hashtagi', files: ['captions.system.md', 'captions.user.md'] },
};
const ALL = new Set(Object.values(ROLE_FILES).flatMap((r) => r.files));

interface Version {
  id: string;
  ts: string;
  note: string;
  chars: number;
}

const versionsDir = (file: string) => path.join(paths.prompts, '.versions', file);
const indexFile = (file: string) => path.join(versionsDir(file), 'index.json');
const listVersions = (file: string) => readJson<Version[]>(indexFile(file), []);

function addVersion(file: string, content: string, note: string): Version {
  const v: Version = { id: new Date().toISOString().replace(/[:.]/g, '-'), ts: new Date().toISOString(), note: note.trim() || 'zapis', chars: content.length };
  fs.mkdirSync(versionsDir(file), { recursive: true });
  fs.writeFileSync(path.join(versionsDir(file), `${v.id}.md`), content, 'utf8');
  writeJsonAtomic(indexFile(file), [v, ...listVersions(file)]);
  return v;
}

function check(file: string) {
  if (!ALL.has(file)) throw Object.assign(new Error('Nieznany plik promptu'), { statusCode: 404 });
}

function save(file: string, content: string, note: string) {
  const target = path.join(paths.prompts, file);
  // The first save also keeps the pre-GUI content as a version, so nothing is ever lost.
  if (!listVersions(file).length && fs.existsSync(target)) addVersion(file, fs.readFileSync(target, 'utf8'), 'stan sprzed pierwszej edycji w panelu');
  writeFileAtomic(target, content);
  return addVersion(file, content, note);
}

export function promptRoutes(app: FastifyInstance) {
  app.get('/api/prompts', async () =>
    Object.entries(ROLE_FILES).map(([role, r]) => ({
      role,
      label: r.label,
      files: r.files.map((f) => ({ file: f, content: fs.readFileSync(path.join(paths.prompts, f), 'utf8'), versions: listVersions(f), hasDefault: fs.existsSync(path.join(paths.prompts, '.defaults', f)) })),
    })),
  );

  app.put<{ Params: { file: string }; Body: { content: string; note?: string } }>('/api/prompts/:file', async (req) => {
    check(req.params.file);
    if (typeof req.body?.content !== 'string' || !req.body.content.trim()) throw Object.assign(new Error('Pusty prompt'), { statusCode: 400 });
    return { version: save(req.params.file, req.body.content, req.body.note ?? '') };
  });

  app.get<{ Params: { file: string; id: string } }>('/api/prompts/:file/versions/:id', async (req) => {
    check(req.params.file);
    const f = path.join(versionsDir(req.params.file), `${path.basename(req.params.id)}.md`);
    if (!fs.existsSync(f)) throw Object.assign(new Error('Brak wersji'), { statusCode: 404 });
    return { content: fs.readFileSync(f, 'utf8') };
  });

  app.post<{ Params: { file: string; id: string } }>('/api/prompts/:file/versions/:id/restore', async (req) => {
    check(req.params.file);
    const f = path.join(versionsDir(req.params.file), `${path.basename(req.params.id)}.md`);
    if (!fs.existsSync(f)) throw Object.assign(new Error('Brak wersji'), { statusCode: 404 });
    const v = listVersions(req.params.file).find((x) => x.id === req.params.id);
    return { version: save(req.params.file, fs.readFileSync(f, 'utf8'), `przywrócono wersję z ${v ? new Date(v.ts).toLocaleString('pl-PL') : req.params.id}`) };
  });

  app.post<{ Params: { file: string } }>('/api/prompts/:file/restore-default', async (req) => {
    check(req.params.file);
    const d = path.join(paths.prompts, '.defaults', req.params.file);
    if (!fs.existsSync(d)) throw Object.assign(new Error('Brak wersji domyślnej'), { statusCode: 404 });
    return { version: save(req.params.file, fs.readFileSync(d, 'utf8'), 'przywrócono domyślny') };
  });

  /** "Dopisek na ten przebieg": consumed and deleted by the next pipeline run. */
  app.get('/api/notes', async () => readJson<Record<string, string>>(path.join(paths.cache, 'run-notes.json'), {}));
  app.put<{ Body: Record<string, string> }>('/api/notes', async (req) => {
    const clean = Object.fromEntries(Object.entries(req.body ?? {}).filter(([k, v]) => k in ROLE_FILES && typeof v === 'string' && v.trim()));
    const f = path.join(paths.cache, 'run-notes.json');
    if (Object.keys(clean).length) writeJsonAtomic(f, clean);
    else fs.rmSync(f, { force: true });
    return clean;
  });
}
