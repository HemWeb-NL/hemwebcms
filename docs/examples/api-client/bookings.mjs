#!/usr/bin/env node
// A program outside the XMS that uses its API with an API key: lists the new table reservations of the Bookings
// example module and, with --confirm, confirms them. Node.js 18 or newer (fetch is built in), no packages.
//
//   HEMWEB_URL=https://www.example.com HEMWEB_KEY=hwx_… node bookings.mjs [--confirm]
//
// Make the key in the admin under Help → API keys: "Read only" to list, "Read and write" to confirm.
const base = (process.env.HEMWEB_URL || '').replace(/\/+$/, '');
const key = process.env.HEMWEB_KEY || '';
if (!base || !key.startsWith('hwx_')) { console.error('Set HEMWEB_URL and HEMWEB_KEY'); process.exit(1); }

async function api(method, path, body) {
  const res = await fetch(`${base}/admin/api${path}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 429) {                         // too many requests: wait as long as the XMS asks, then once more
    await new Promise((r) => setTimeout(r, (+res.headers.get('retry-after') || 5) * 1000));
    return api(method, path, body);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${data.error || res.statusText}`);
  return data;
}

const { bookings } = await api('GET', '/bookings?status=new');
if (!bookings.length) console.log('No new reservations.');
for (const b of bookings) {
  console.log(`${b.at.replace('T', ' ')}  ${String(b.people).padStart(2)}p  ${b.name} <${b.email}>${b.note ? '  “' + b.note + '”' : ''}`);
  if (process.argv.includes('--confirm')) {
    await api('POST', `/bookings/${b.id}/status`, { status: 'confirmed' });
    console.log('  confirmed');
  }
}
