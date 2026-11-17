// A reporter for `node --test` (module test suites, see index.js): one JSON line per top-level test, as it finishes.
// A test file that fails as a whole (it does not load, or its process stops) only says "test failed": its own output
// (stderr, and stdout that is not TAP) is added to the message, so the report shows why.
const ANSI = /\x1b\[[0-9;]*m/g;
const message = (e) => {
  if (!e) return '';
  const inner = e.cause && typeof e.cause === 'object' ? e.cause : e;
  return String(inner.message || inner || '').replace(ANSI, '').trim().slice(0, 2000);
};
const TAP = /^\s*(TAP version|#|ok |not ok |1\.\.|---|\.\.\.|duration_ms|type:|location:|failureType:|error:|code:|stack:|\s{2,}\S)/;
export default async function* reporter(source) {
  const out = new Map();   // file → its last output
  const subs = new Map();  // file → the failed subtests of the test that runs now (a suite's message is only "n subtests failed")
  const keep = (file, text) => { if (!file || !text) return; out.set(file, ((out.get(file) || '') + text).slice(-6000)); };
  for await (const ev of source) {
    if (ev.type === 'test:stderr') { keep(ev.data.file, String(ev.data.message || '')); continue; }
    if (ev.type === 'test:stdout') { keep(ev.data.file, String(ev.data.message || '').split('\n').filter((l) => l.trim() && !TAP.test(l)).map((l) => l + '\n').join('')); continue; }
    if (ev.type === 'test:start' && ev.data.nesting === 0) subs.set(ev.data.file || '', []);
    if (ev.type === 'test:fail' && ev.data.nesting > 0) {
      const m = message((ev.data.details || {}).error);
      if (!/^\d+ subtests? failed$/i.test(m)) (subs.get(ev.data.file || '') || subs.set(ev.data.file || '', []).get(ev.data.file || '')).push(`✗ ${ev.data.name}\n${m.split('\n').slice(0, 12).join('\n')}`);
      continue;
    }
    if (ev.type === 'test:start' && ev.data.nesting === 0) yield JSON.stringify({ t: 'start', file: ev.data.file || '', name: ev.data.name }) + '\n';
    if ((ev.type !== 'test:pass' && ev.type !== 'test:fail') || ev.data.nesting !== 0) continue;
    const d = ev.data, det = d.details || {};
    const status = d.skip !== undefined || d.todo !== undefined ? 'skip' : ev.type === 'test:pass' ? 'pass' : 'fail';
    let msg = status === 'fail' ? message(det.error) : typeof d.skip === 'string' ? d.skip : typeof d.todo === 'string' ? d.todo : '';
    const whole = status === 'fail' && d.file && (d.name === d.file || /^test failed$/i.test(msg) || det.error?.failureType === 'testCodeFailure' && !det.error?.cause);
    if (whole && out.get(d.file)) {
      const text = out.get(d.file).replace(ANSI, '').trim();
      msg = (msg && !/^test failed$/i.test(msg) ? msg + '\n\n' : '') + text.split('\n').slice(-40).join('\n');
      if (det.error && det.error.exitCode !== undefined) msg += `\n(exit code ${det.error.exitCode})`;
    }
    const failedSubs = status === 'fail' ? subs.get(d.file || '') || [] : [];
    if (failedSubs.length && (/subtests? failed/i.test(msg) || !msg)) msg = failedSubs.join('\n\n');
    yield JSON.stringify({ t: 'result', file: d.file || '', name: d.name, status, ms: Math.round(det.duration_ms || 0), message: msg.slice(0, 4000) }) + '\n';
  }
}
