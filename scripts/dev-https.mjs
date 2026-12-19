// Serves the app over HTTPS on the local network for phone testing without a
// tunnel. Uses a self-signed certificate that includes every LAN IPv4 address,
// so phones on the same Wi-Fi can open https://<lan-ip>:<port>/ar/marker.
// iOS will warn that the certificate is not trusted; proceed only for testing.
import https from 'node:https';
import os from 'node:os';
import selfsigned from 'selfsigned';
import { MARKER_ID } from '../src/config.js';

// Import the server in helper mode so it does not also bind the plain HTTP port.
process.env.DTL_IMPORT_ONLY = '1';
const { createApp } = await import('../server.js');

const HTTPS_PORT = Number.parseInt(process.env.HTTPS_PORT ?? '3443', 10);

const lanAddresses = [];
for (const addresses of Object.values(os.networkInterfaces())) {
  for (const address of addresses ?? []) {
    if (address.family === 'IPv4' && !address.internal) lanAddresses.push(address.address);
  }
}

const altNames = [
  { type: 2, value: 'localhost' },
  { type: 7, ip: '127.0.0.1' },
  ...lanAddresses.map((ip) => ({ type: 7, ip })),
];

const pems = await selfsigned.generate([{ name: 'commonName', value: 'localhost' }], {
  days: 30,
  keySize: 2048,
  extensions: [
    { name: 'basicConstraints', cA: false },
    { name: 'subjectAltName', altNames },
  ],
});

const server = https.createServer({ key: pems.private, cert: pems.cert }, createApp({ recoverPending: true }));
server.listen(HTTPS_PORT, '0.0.0.0', () => {
  console.log(`HTTPS dev server listening on port ${HTTPS_PORT}`);
  console.log(`  Desktop: https://localhost:${HTTPS_PORT}/ar/${MARKER_ID}`);
  for (const ip of lanAddresses) {
    console.log(`  Phone (same Wi-Fi): https://${ip}:${HTTPS_PORT}/ar/${MARKER_ID}`);
    console.log(`    Card with matching QR: https://${ip}:${HTTPS_PORT}/api/cards/${MARKER_ID}`);
  }
  if (lanAddresses.length === 0) {
    console.log('  No LAN IPv4 address found; connect this computer to Wi-Fi first.');
  }
  console.log('  Self-signed certificate: accept the browser warning once on the phone.');
});
