'use strict';
/*
 * The API reference of HemWeb XMS (OpenAPI 3.1), built from the admin API as it runs.
 *
 * routes(api)      every route of the admin API: method, path, the module that added it, how it is protected
 * inventory(api)   the same with the request fields each handler reads (only from the readable source, not from the
 *                  obfuscated build): written to docs/api/endpoints.json by scripts/api-docs.js
 * spec(api, opts)  the OpenAPI document: the routes that run on this site, with the summaries and fields from
 *                  docs/api/endpoints.json (English and Dutch), and a plain entry for a route that isn't described there
 *                  (a module of the site's own can describe its routes itself: module.apiDocs, see docs/api/README.md)
 */
const fs = require('fs');
const path = require('path');
const config = require('./config');

const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

// ---------- the routes ----------
function routes(api, { runtime = [] } = {}) {
  const rbac = require('./rbac');
  const out = [];
  const walk = (stack, prefix, module) => {
    for (const layer of stack || []) {
      const mod = layer.hemwebModule || module || 'core';
      if (layer.route) {
        const handles = layer.route.stack.map((l) => l.handle);
        const perms = [...new Set(handles.flatMap((h) => h.perms || []))];
        const auth = perms.length ? 'permission' : handles.some((h) => h === rbac.requireAuth) ? 'signed-in' : 'public';
        const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
        for (const p of paths) {
          if (typeof p !== 'string') continue;   // a regular expression: not documented
          for (const m of METHODS) if (layer.route.methods[m]) out.push({ method: m.toUpperCase(), path: prefix + p, module: mod, auth, perms, handler: handles[handles.length - 1] });
        }
      } else if (layer.name === 'router' && layer.handle && layer.handle.stack) {
        const sub = mountPath(layer);
        if (sub !== null) walk(layer.handle.stack, prefix + sub, mod);
      }
    }
  };
  walk(api.stack, '', null);
  for (const r of runtime) walk(r.router.stack, '', r.id);
  // the same method and path twice (a later route that only runs when the first one passes): the first one counts
  const seen = new Set();
  return out.filter((r) => { const k = key(r); if (seen.has(k)) return false; seen.add(k); return true; });
}
// the path an express 4 sub-router is mounted on, from its regular expression ("/x" → /^\/x\/?(?=\/|$)/i)
function mountPath(layer) {
  if (layer.regexp && layer.regexp.fast_slash) return '';
  const src = layer.regexp && layer.regexp.source;
  const m = src && /^\^((?:\\\/[\w-]+)+)\\\/\?\(\?=\\\/\|\$\)$/.exec(src);
  return m ? m[1].replace(/\\\//g, '/') : null;
}
const key = (r) => `${r.method} ${r.path}`;

// ---------- the fields a handler reads (readable source only) ----------
function fieldsOf(fn) {
  const src = typeof fn === 'function' ? Function.prototype.toString.call(fn) : '';
  const pick = (obj) => {
    const names = new Set();
    const add = (n) => { if (/^[a-zA-Z_$][\w$]*$/.test(n) && n.length < 40) names.add(n); };
    const direct = new RegExp(`\\breq\\.${obj}\\??\\.([a-zA-Z_$][\\w$]*)`, 'g');
    for (const m of src.matchAll(direct)) add(m[1]);
    const bracket = new RegExp(`\\breq\\.${obj}\\??\\.?\\[['"]([\\w-]+)['"]\\]`, 'g');
    for (const m of src.matchAll(bracket)) add(m[1]);
    // const { a, b: c, d = 1 } = req.body (|| {})
    const destr = new RegExp(`(?:const|let|var)\\s*\\{([^}]*)\\}\\s*=\\s*\\(?\\s*req\\.${obj}\\b`, 'g');
    for (const m of src.matchAll(destr)) for (const part of m[1].split(',')) add(part.trim().split(/[:=\s]/)[0].replace(/^\.\.\./, ''));
    // const b = req.body || {} … b.x
    const alias = new RegExp(`(?:const|let|var)\\s+([a-zA-Z_$][\\w$]*)\\s*=\\s*\\(?\\s*req\\.${obj}\\b(?!\\.)`, 'g');
    for (const m of src.matchAll(alias)) {
      for (const f of src.matchAll(new RegExp(`(?<![\\w$.])${m[1].replace(/\$/g, '\\$')}\\??\\.([a-zA-Z_$][\\w$]*)`, 'g'))) add(f[1]);
      for (const f of src.matchAll(new RegExp(`(?:const|let|var)\\s*\\{([^}]*)\\}\\s*=\\s*${m[1].replace(/\$/g, '\\$')}\\b`, 'g'))) for (const part of f[1].split(',')) add(part.trim().split(/[:=\s]/)[0]);
    }
    return [...names].filter((n) => !['length', 'toString', 'hasOwnProperty'].includes(n)).sort();
  };
  return { query: pick('query'), body: pick('body') };
}

function inventory(api, opts) {
  return routes(api, opts).map(({ handler, ...r }) => ({ ...r, ...fieldsOf(handler) }));
}

// ---------- the descriptions (docs/api/endpoints.json) ----------
const DOCS_DIR = () => [path.join(config.CODE_DIR || '', 'docs'), path.join(__dirname, '..', '..', 'docs')].find((d) => fs.existsSync(path.join(d, 'api', 'endpoints.json'))) || path.join(__dirname, '..', '..', 'docs');
let cache = null;
function described() {
  const file = path.join(DOCS_DIR(), 'api', 'endpoints.json');
  try {
    const st = fs.statSync(file);
    if (!cache || cache.mtime !== st.mtimeMs) cache = { mtime: st.mtimeMs, data: JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch { cache = { mtime: 0, data: { modules: {}, routes: {} } }; }
  return cache.data;
}

// ---------- the OpenAPI document ----------
const TEXT = {
  en: {
    title: 'HemWeb XMS API',
    unknown: 'Not described yet.',
    public: 'Public: no sign-in needed.', signedIn: 'Any signed-in user.', permission: 'Needs the permission',
    readOnly: 'Read-only API keys can call this.', writes: 'Needs an API key with read and write access.',
    ok: 'Success (JSON).', unauth: 'Not signed in, or the API key is missing, wrong, expired or revoked.', forbidden: 'Not allowed: the permission is missing, or a read-only key tried to change something.',
    notFound: 'Not found.', bad: 'The request is not valid; `error` says why.', limit: 'Too many requests: wait the number of seconds in Retry-After.',
    keyDesc: 'An API key, made under Help → API keys: `Authorization: Bearer hwx_…`. It acts as the user who made it, with that user’s permissions.',
    cookieDesc: 'The session of a signed-in browser (the admin itself). A request that changes something also sends the `X-CSRF-Token` header.',
  },
  nl: {
    title: 'HemWeb XMS API',
    unknown: 'Nog niet beschreven.',
    public: 'Openbaar: inloggen is niet nodig.', signedIn: 'Elke ingelogde gebruiker.', permission: 'Nodig: het recht',
    readOnly: 'Ook met een API-sleutel die alleen mag lezen.', writes: 'Nodig: een API-sleutel die mag lezen en schrijven.',
    ok: 'Gelukt (JSON).', unauth: 'Niet ingelogd, of de API-sleutel ontbreekt, klopt niet, is verlopen of ingetrokken.', forbidden: 'Niet toegestaan: het recht ontbreekt, of een sleutel die alleen mag lezen probeerde iets te wijzigen.',
    notFound: 'Niet gevonden.', bad: 'Het verzoek is niet geldig; `error` zegt waarom.', limit: 'Te veel verzoeken: wacht het aantal seconden uit Retry-After.',
    keyDesc: 'Een API-sleutel, gemaakt onder Help → API-sleutels: `Authorization: Bearer hwx_…`. Hij werkt als de gebruiker die hem maakte, met diens rechten.',
    cookieDesc: 'De sessie van een ingelogde browser (het beheer zelf). Een verzoek dat iets wijzigt, stuurt ook de header `X-CSRF-Token` mee.',
  },
};
const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
const opPath = (p) => p.replace(/:([A-Za-z_]\w*)(\([^)]*\))?\??/g, '{$1}');
const opId = (r) => (r.method.toLowerCase() + r.path.replace(/:([A-Za-z_]\w*)(\([^)]*\))?\??/g, 'By_$1').replace(/[^A-Za-z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : ''))).slice(0, 120);

/**
 * @param api      the admin API router
 * @param lang     'en' | 'nl'
 * @param only     'all' (every route that runs here) | 'core' (the routes of the XMS itself: for the public reference)
 * @param server   the address of this site ('' for a relative /admin/api)
 * @param modules  the module list (core/modules.js), for module names and module.apiDocs
 */
function spec(api, { lang = 'en', only = 'all', server = '', modules = null, runtime = [] } = {}) {
  const T = TEXT[lang] || TEXT.en;
  const d = described();
  const mods = modules ? modules.list() : [];
  const builtInIds = new Set(mods.filter((m) => !m.external).map((m) => m.id).concat('core'));
  let list = routes(api, { runtime });
  if (only === 'core') list = list.filter((r) => builtInIds.has(r.module) && d.routes[key(r)]);
  const paths = {};
  const tags = new Map();
  for (const r of list) {
    const own = mods.find((m) => m.id === r.module);
    const fromModule = own && own.apiDocs && own.apiDocs[key(r)];
    const info = d.routes[key(r)] || fromModule || {};
    const text = (o) => (o && (o[lang] || o.en)) || '';
    const summary = text(info) || T.unknown;
    const tag = r.module;
    if (!tags.has(tag)) {
      const md = d.modules[tag] || (own && own.apiDocs && own.apiDocs._module) || {};
      tags.set(tag, { name: tag, 'x-displayName': text(md.name ? { en: md.name.en || md.name, nl: md.name.nl || md.name.en || md.name } : null) || (own && own.name) || tag, description: text(md) || (own && own.description) || '' });
    }
    const access = r.auth === 'public' ? T.public : r.auth === 'signed-in' ? T.signedIn : `${T.permission} ${r.perms.map((p) => '`' + p + '`').join(' / ')}.`;
    const keyNote = r.auth === 'public' ? '' : ' ' + (SAFE.has(r.method) ? T.readOnly : T.writes);
    const params = [...r.path.matchAll(/:([A-Za-z_]\w*)(\([^)]*\))?(\?)?/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: /id$/i.test(m[1]) || /\\d/.test(m[2] || '') ? 'integer' : 'string' } }));
    for (const q of info.query || []) params.push({ name: q, in: 'query', required: false, schema: { type: 'string' }, description: (info.fields && text(info.fields[q])) || '' });
    const op = {
      tags: [tag], operationId: opId(r), summary,
      description: [text(info.details), access + keyNote].filter(Boolean).join('\n\n'),
      'x-permissions': r.perms, 'x-access': r.auth,
      parameters: params.length ? params : undefined,
      responses: {
        200: { description: T.ok, content: { 'application/json': { schema: { type: 'object' } } } },
        ...(r.auth === 'public' ? {} : { 401: { description: T.unauth }, 403: { description: T.forbidden } }),
        400: { description: T.bad, content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
        404: { description: T.notFound },
        429: { description: T.limit },
      },
      security: r.auth === 'public' ? [] : [{ apiKey: [] }, { session: [] }],
    };
    if (!SAFE.has(r.method) && (info.body || []).length) {
      op.requestBody = { required: false, content: { 'application/json': { schema: { type: 'object', properties: Object.fromEntries(info.body.map((f) => { const d = info.fields && text(info.fields[f]); return [f, d ? { description: d } : {}]; })) } } } };
    }
    const p = opPath(r.path);
    (paths[p] ||= {})[r.method.toLowerCase()] = op;
  }
  const intro = readText(path.join(DOCS_DIR(), 'api', `intro.${lang}.md`)) || readText(path.join(DOCS_DIR(), 'api', 'intro.en.md')) || '';
  return {
    openapi: '3.1.0',
    info: { title: T.title, version: config.CMS_VERSION, description: intro, 'x-language': lang },
    servers: [{ url: `${server || ''}/admin/api` }],
    tags: [...tags.values()].sort((a, b) => a.name.localeCompare(b.name)),
    paths,
    components: {
      securitySchemes: {
        apiKey: { type: 'http', scheme: 'bearer', bearerFormat: 'hwx_…', description: T.keyDesc },
        session: { type: 'apiKey', in: 'cookie', name: 'hw_sid', description: T.cookieDesc },
      },
      schemas: { Error: { type: 'object', properties: { error: { type: 'string' } }, required: ['error'] } },
    },
  };
}
const readText = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };

module.exports = { routes, inventory, fieldsOf, spec, described, docsDir: DOCS_DIR, key };
