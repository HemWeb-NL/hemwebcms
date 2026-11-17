'use strict';
/*
 * The complete test report (Tests and security → Download report): one HTML file that opens anywhere and prints
 * to PDF, or the same data as JSON.
 *
 *   overview      the newest run of every suite (and of continuous integration), with the versions of the CMS and the site
 *   problems      every failed test, crawler error and warning, across all suites, first
 *   security      the security checks and every known vulnerability per part (when the user may see them)
 *   details       every test of every suite: group, name, result, duration, message; for the crawler every page
 *   history       the last runs
 */
const ui = require('../../core/ui-i18n');

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dur = (ms) => (ms < 1000 ? `${ms || 0} ms` : ms < 120e3 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 60000)} min`);
const SEV = ['critical', 'high', 'moderate', 'low', 'info'];

/** Every problem of one run: [{ level: 'fail' | 'warn', where, name, message }]. */
function problems(run) {
  const out = [];
  const r = run.results || {};
  if (r.error) out.push({ level: 'fail', where: run.suite_name, name: 'The run did not finish', message: r.error });
  for (const x of r.results || []) if (x.status === 'fail' || x.status === 'warn') out.push({ level: x.status, where: run.suite_name, group: x.group || '', name: x.name, message: x.message || '' });
  for (const p of r.pages || []) for (const i of p.issues || []) if (i.level === 'error' || i.level === 'warn') out.push({ level: i.level === 'error' ? 'fail' : 'warn', where: run.suite_name, name: p.path, message: i.text });
  return out;
}

/** The report's data: { generated_at, site, by, versions, status, suites[], problems[], security, history[] }. */
function data({ site, by, versions, suites, history, security }) {
  const all = suites.filter((s) => s.run).flatMap((s) => problems(s.run));
  const states = suites.map((s) => (s.run ? s.run.status : 'none'));
  const secBad = security && security.status === 'fail';
  const status = states.includes('fail') || secBad ? 'fail' : states.includes('warn') || states.includes('none') || (security && security.status === 'warn') ? 'warn' : 'pass';
  return { generated_at: new Date().toISOString(), site, by, versions, status, suites, problems: all, security, history };
}

function html(d, lang) {
  const T = (s, ...a) => ui.t(lang, s, ...a);
  const tr = (s) => ui.tr(lang, s);
  const when = (s) => {
    if (!s) return '';
    const t = new Date(/Z$|[+-]\d\d:?\d\d$/.test(s) ? s : String(s).replace(' ', 'T') + 'Z');
    return isNaN(t) ? s : t.toLocaleString(lang === 'nl' ? 'nl-NL' : 'en-GB', { timeZone: process.env.TZ || 'Europe/Amsterdam', dateStyle: 'medium', timeStyle: 'short' });
  };
  const ST = { pass: ['ok', 'Passed'], warn: ['warn', 'Passed with warnings'], fail: ['bad', 'Failed'], skip: ['', 'Skipped'], running: ['', 'Running…'], none: ['warn', 'Not run yet'], ok: ['ok', 'OK'], error: ['bad', 'Error'], vulnerable: ['bad', 'Vulnerable'] };
  const chip = (s, label) => { const x = ST[s] || ['', s]; return `<span class="chip ${x[0]}">${esc(label || T(x[1]))}</span>`; };
  const sum = (r) => {
    const s = r.summary || {};
    if (s.interrupted) return T('Interrupted (the CMS restarted)');
    if (s.pages !== undefined) return T('{} pages · {} files · {} errors · {} warnings', s.pages, s.files, s.errors, s.warnings);
    if (s.total === undefined) return '';
    return T('{} of {} passed', s.passed, s.total) + (s.failed ? ' · ' + T('{} failed', s.failed) : '') + (s.warnings ? ' · ' + T('{} warnings', s.warnings) : '') + (s.skipped ? ' · ' + T('{} skipped', s.skipped) : '');
  };
  const anchor = (s) => 'suite-' + String(s).replace(/[^a-z0-9]+/gi, '-');
  const fails = d.problems.filter((p) => p.level === 'fail'), warns = d.problems.filter((p) => p.level === 'warn');
  const ver = (v) => v ? `${esc(v.name || '')} ${esc(v.version || '')}${v.sha ? ` <span class="mono">${esc(v.sha.slice(0, 7))}</span>` : ''}${v.dirty && v.dirty.length ? ` <span class="muted">· ${esc(T('{} changed file(s) not in git', v.dirty.length))}</span>` : ''}` : '';
  const verdict = d.status === 'pass' ? T('Everything passed') : d.status === 'fail' ? T('{} problem(s) found', fails.length || 1) : T('Passed, with {} warning(s)', warns.length);

  // ---- overview
  let out = `<header class="top"><div><h1>${esc(T('Test report'))}${d.site ? ` · ${esc(d.site)}` : ''}</h1>
<p class="muted">${esc(T('Made {} by {}', when(d.generated_at), d.by || '–'))}</p></div>
<div class="verdict ${ST[d.status][0]}"><b>${esc(verdict)}</b></div></header>
<dl class="meta"><dt>${esc(T('CMS'))}</dt><dd>${ver(d.versions.cms)}</dd>${d.versions.site ? `<dt>${esc(T('Website'))}</dt><dd>${ver(d.versions.site)}</dd>` : ''}<dt>Node.js</dt><dd>${esc(d.versions.node)}</dd></dl>
<h2>${esc(T('Overview'))}</h2>
<table><thead><tr><th>${esc(T('Suite'))}</th><th>${esc(T('Result'))}</th><th>${esc(T('Summary'))}</th><th>${esc(T('Run on'))}</th><th>${esc(T('Duration'))}</th><th>${esc(T('Started by'))}</th></tr></thead><tbody>
${d.suites.map((s) => `<tr><td><a href="#${anchor(s.id)}">${esc(tr(s.name))}</a></td><td>${s.run ? chip(s.run.status) : chip('none')}</td><td>${s.run ? esc(sum(s.run)) : ''}</td><td>${s.run ? esc(when(s.run.started_at)) : ''}</td><td>${s.run ? esc(dur(s.run.ms)) : ''}</td><td>${s.run ? esc(tr(s.run.by)) : ''}</td></tr>`).join('')}
${d.security && d.security.packages ? `<tr><td><a href="#security">${esc(T('Package vulnerabilities'))}</a></td><td>${chip(d.security.packages.total ? 'fail' : d.security.packages.errors ? 'warn' : 'pass')}</td><td>${esc(T('{} vulnerable package(s)', d.security.packages.total))}</td><td>${esc(when(d.security.packages.checked_at))}</td><td></td><td>${esc(tr(d.security.packages.by || ''))}</td></tr>` : ''}
</tbody></table>`;

  // ---- problems, across every suite
  const plist = (list) => `<table class="problems"><thead><tr><th>${esc(T('Suite'))}</th><th>${esc(T('Test or page'))}</th><th>${esc(T('Message'))}</th></tr></thead><tbody>${list.map((p) => `<tr><td>${esc(tr(p.where))}</td><td>${p.group ? `<span class="muted">${esc(tr(p.group))}</span><br>` : ''}<b>${esc(tr(p.name))}</b></td><td><pre>${esc(tr(p.message))}</pre></td></tr>`).join('')}</tbody></table>`;
  out += `<h2>${esc(T('Problems'))}</h2>`;
  if (!d.problems.length) out += `<p class="none">${esc(T('No failed tests and no warnings.'))}</p>`;
  if (fails.length) out += `<h3>${esc(T('Failed ({})', fails.length))}</h3>${plist(fails)}`;
  if (warns.length) out += `<h3>${esc(T('Warnings ({})', warns.length))}</h3>${plist(warns)}`;

  // ---- packages and security
  if (d.security) {
    const s = d.security, a = s.packages;
    out += `<h2 id="security">${esc(T('Packages and security'))}</h2><table><thead><tr><th>${esc(T('Security check'))}</th><th>${esc(T('Result'))}</th><th>${esc(T('Details'))}</th></tr></thead><tbody>
${s.checks.map((c) => `<tr><td>${esc(T(c.label))}</td><td>${chip(c.status === 'ok' ? 'ok' : c.status === 'fail' ? 'fail' : 'warn', T(c.status === 'ok' ? 'OK' : c.status === 'fail' ? 'Not OK' : 'Attention'))}</td><td>${esc(tr(c.detail))}</td></tr>`).join('')}</tbody></table>`;
    if (!a) out += `<p class="muted">${esc(T('The packages were not checked yet.'))}</p>`;
    else for (const sc of a.scopes || []) {
      out += `<h3>${esc(T('Packages: {}', tr(sc.name)))} ${chip(sc.status)}</h3>`;
      if (sc.status === 'error') { out += `<p><pre>${esc(tr(sc.error))}</pre></p>`; continue; }
      if (!sc.items || !sc.items.length) { out += `<p class="none">${esc(T('No known vulnerabilities.'))}</p>`; continue; }
      out += `<table><thead><tr><th>${esc(T('Package'))}</th><th>${esc(T('Severity'))}</th><th>${esc(T('Problem'))}</th><th>${esc(T('Versions'))}</th><th>${esc(T('Solution'))}</th></tr></thead><tbody>${sc.items.map((i) => `<tr><td><b>${esc(i.package)}</b>${i.direct ? '' : ` <span class="muted">(${esc(T('dependency'))})</span>`}</td><td>${chip(SEV.indexOf(i.severity) < 2 ? 'fail' : 'warn', T(i.severity))}</td><td>${i.url ? `<a href="${esc(i.url)}">${esc(i.title)}</a>` : esc(i.title)}</td><td class="mono">${esc(i.range)}</td><td>${esc(tr(i.fix))}</td></tr>`).join('')}</tbody></table>`;
    }
    if (s.events && s.events.length) out += `<h3>${esc(T('Security log, last {} days', s.days))}</h3><table><tbody>${s.events.map((e) => `<tr><td>${esc(T(e.label))}</td><td class="num">${e.count}</td></tr>`).join('')}</tbody></table>`;
  }

  // ---- every test of every suite
  out += `<h2>${esc(T('All results'))}</h2>`;
  for (const s of d.suites) {
    const r = s.run;
    out += `<section id="${anchor(s.id)}"><h3>${esc(tr(s.name))} ${r ? chip(r.status) : chip('none')}</h3>`;
    if (!r) { out += `<p class="muted">${esc(T('Not run yet'))}</p></section>`; continue; }
    out += `<p class="muted">${esc(sum(r))} · ${esc(when(r.started_at))} · ${esc(dur(r.ms))}</p>`;
    const res = r.results || {};
    if (res.error) out += `<pre class="err">${esc(res.error)}</pre>`;
    if (res.results && res.results.length) {
      const order = { fail: 0, warn: 1, skip: 2, pass: 3 };
      const list = [...res.results].sort((x, y) => (order[x.status] ?? 4) - (order[y.status] ?? 4));
      out += `<table><thead><tr><th>${esc(T('Group'))}</th><th>${esc(T('Test'))}</th><th>${esc(T('Result'))}</th><th>${esc(T('Duration'))}</th><th>${esc(T('Message'))}</th></tr></thead><tbody>${list.map((x) => `<tr class="r-${esc(x.status)}"><td class="muted">${esc(tr(x.group || ''))}</td><td>${esc(tr(x.name))}</td><td>${chip(x.status)}</td><td class="num">${esc(dur(x.ms || 0))}</td><td>${x.message ? `<pre>${esc(tr(x.message))}</pre>` : ''}</td></tr>`).join('')}</tbody></table>`;
    }
    if (res.pages) {
      const lv = { error: 'fail', warn: 'warn', info: '' };
      out += `<table><thead><tr><th>${esc(T('Page or file'))}</th><th>${esc(T('Status'))}</th><th>${esc(T('Time'))}</th><th>${esc(T('Findings'))}</th></tr></thead><tbody>${res.pages.map((p) => `<tr><td class="mono">${esc(p.path)}${p.title ? `<br><span class="muted">${esc(p.title)}</span>` : ''}</td><td class="num">${esc(p.status)}</td><td class="num">${esc(dur(p.ms || 0))}</td><td>${(p.issues || []).map((i) => `<div>${lv[i.level] ? chip(lv[i.level], T(i.level === 'error' ? 'Error' : 'Warning')) : `<span class="chip">${esc(T('Note'))}</span>`} ${esc(tr(i.text))}</div>`).join('')}</td></tr>`).join('')}</tbody></table>`;
    }
    out += '</section>';
  }

  // ---- history
  out += `<h2>${esc(T('History'))}</h2><table><thead><tr><th>${esc(T('Run on'))}</th><th>${esc(T('Suite'))}</th><th>${esc(T('Result'))}</th><th>${esc(T('Summary'))}</th><th>${esc(T('Duration'))}</th><th>${esc(T('Started by'))}</th></tr></thead><tbody>
${d.history.map((r) => `<tr><td>${esc(when(r.started_at))}</td><td>${esc(tr(r.suite_name))}</td><td>${chip(r.status)}</td><td>${esc(sum(r))}</td><td>${esc(dur(r.ms))}</td><td>${esc(tr(r.by))}</td></tr>`).join('')}</tbody></table>`;

  return `<!doctype html><html lang="${lang === 'nl' ? 'nl' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(T('Test report'))}${d.site ? ` · ${esc(d.site)}` : ''} · ${esc(d.generated_at.slice(0, 10))}</title><style>
:root{--ink:#22262D;--muted:#5D636C;--line:#E0E3E8;--slab:#EDF0F3;--red:#C21D14;--green:#16A34A;--amber:#B45309}
*{box-sizing:border-box}body{margin:0;background:#F5F6F8;color:var(--ink);font:14px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:1200px;margin:0 auto;padding:32px 16px 64px}h1{font-size:1.7rem;margin:0 0 .2rem;letter-spacing:-.02em}h2{font-size:1.25rem;margin:2.2rem 0 .7rem;padding-top:.6rem;border-top:2px solid var(--ink)}h3{font-size:1.02rem;margin:1.4rem 0 .5rem}
.top{display:flex;gap:16px;justify-content:space-between;align-items:flex-start;flex-wrap:wrap}.muted{color:var(--muted)}.none{color:var(--green);font-weight:600}
.verdict{padding:.6rem 1rem;border-radius:10px;border:1.5px solid}.verdict.ok{color:var(--green);border-color:#BBE5CA;background:#F0FAF3}.verdict.bad{color:var(--red);border-color:#F3C7C4;background:#FDF2F1}.verdict.warn{color:var(--amber);border-color:#F5D9A8;background:#FFF8EC}
.meta{display:grid;grid-template-columns:max-content 1fr;gap:.2rem 1rem;margin:1rem 0}.meta dt{color:var(--muted)}.meta dd{margin:0}
table{width:100%;border-collapse:collapse;background:#fff;border:1px solid var(--line);border-radius:10px;overflow:hidden;margin:.4rem 0 1rem}
th{text-align:left;font-size:.72rem;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);background:var(--slab);padding:.45rem .6rem}
td{padding:.45rem .6rem;border-top:1px solid var(--line);vertical-align:top}td.num{white-space:nowrap;text-align:right}.mono,pre{font-family:ui-monospace,Consolas,monospace;font-size:.82rem}
pre{margin:0;white-space:pre-wrap;word-break:break-word}pre.err{background:#FDF2F1;border:1px solid #F3C7C4;border-radius:8px;padding:.6rem;color:var(--red)}
.chip{display:inline-block;padding:.05rem .5rem;border-radius:99px;font-size:.75rem;font-weight:700;background:var(--slab);color:var(--muted);white-space:nowrap}.chip.ok{background:#DCF3E4;color:#11632F}.chip.bad{background:#FBE0DE;color:#9F1710}.chip.warn{background:#FCEBCB;color:#8A4A06}
tr.r-fail td{background:#FFF7F6}a{color:var(--red)}section{break-inside:auto}
@media (max-width:700px){table{display:block;overflow-x:auto}}
@media print{body{background:#fff;font-size:11px}main{padding:0;max-width:none}h2{break-after:avoid}tr{break-inside:avoid}a{color:inherit;text-decoration:none}}
</style></head><body><main>${out}</main></body></html>`;
}

module.exports = { data, html, problems };
