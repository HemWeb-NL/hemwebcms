'use strict';
// Server-side events of the CMS for modules (ctx.events), e.g. to empty a page cache:
//   'changed' { what: 'page' | 'menu' | 'fixed' | 'settings' | 'theme' | 'blog' | 'support' | 'product', id, kind }   content visitors may see changed
const { EventEmitter } = require('events');
const bus = new EventEmitter();
bus.setMaxListeners(50);
const changed = (what, id, kind) => { try { bus.emit('changed', { what, id, kind }); } catch (e) { console.error('[events]', e.message); } };
module.exports = Object.assign(bus, { changed });
