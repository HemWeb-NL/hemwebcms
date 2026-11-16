// A reporter for `node --test` (module test suites, see index.js): one JSON line per top-level test, as it finishes.
const ANSI = /\x1b\[[0-9;]*m/g;
const message = (e) => {
  if (!e) return '';
  const inner = e.cause && typeof e.cause === 'object' ? e.cause : e;
  return String(inner.message || inner || '').replace(ANSI, '').trim().slice(0, 2000);
};
export default async function* reporter(source) {
  for await (const ev of source) {
    if (ev.type === 'test:start' && ev.data.nesting === 0) yield JSON.stringify({ t: 'start', file: ev.data.file || '', name: ev.data.name }) + '\n';
    if ((ev.type !== 'test:pass' && ev.type !== 'test:fail') || ev.data.nesting !== 0) continue;
    const d = ev.data, det = d.details || {};
    const status = d.skip !== undefined || d.todo !== undefined ? 'skip' : ev.type === 'test:pass' ? 'pass' : 'fail';
    yield JSON.stringify({ t: 'result', file: d.file || '', name: d.name, status, ms: Math.round(det.duration_ms || 0),
      message: status === 'fail' ? message(det.error) : typeof d.skip === 'string' ? d.skip : typeof d.todo === 'string' ? d.todo : '' }) + '\n';
  }
}
