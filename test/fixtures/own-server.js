'use strict';
// A launcher that serves the site with its own server (as a site with HTTPS does: start({ serve })).
require('../../src/app').start({
  serve: (app) => ({ server: require('http').createServer(app), port: 0, host: '127.0.0.1', url: 'own-server' }),
}).catch((e) => { console.error(e); process.exit(1); });
