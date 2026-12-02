'use strict';
// Makes this server's DKIM key: the private key (PEM) into the file given, the public key (base64, for the DNS record
// hemweb._domainkey) on stdout. Run with the Node.js the installer brings: node dkim.js <key file>
const fs = require('fs');
const { generateKeyPairSync } = require('crypto');
const file = process.argv[2];
if (!file) { console.error('usage: node dkim.js <private key file>'); process.exit(2); }
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
fs.writeFileSync(file, privateKey.export({ type: 'pkcs1', format: 'pem' }));
process.stdout.write(publicKey.export({ type: 'spki', format: 'der' }).toString('base64'));
