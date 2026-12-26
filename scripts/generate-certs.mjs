// Generate a self-signed TLS certificate for the CarMon dev broker.
//
// Run: node scripts/generate-certs.mjs
// Outputs:
//   scripts/certs/carmon-dev.crt   (PEM certificate — used as trust anchor)
//   scripts/certs/carmon-dev.key   (PEM private key)
//
// The certificate is marked `CA:TRUE` on purpose: Android only accepts a
// bundled/installed certificate as a trust anchor if it is a CA certificate.
// It also carries a SAN for the LAN IP so OkHttp's hostname verification
// passes when the app connects to wss://<ip>:9001/mqtt.
//
// Set CARMON_CERT_IPS="10.0.0.5,192.168.1.20" to add more IPs to the SAN.

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const certDir = path.join(scriptDir, 'certs');
mkdirSync(certDir, { recursive: true });

const extraIps = (process.env.CARMON_CERT_IPS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const ips = ['127.0.0.1', '10.169.136.246', ...extraIps];

const altNames = [
  'DNS.1 = localhost',
  ...ips.map((ip, i) => `IP.${i + 1} = ${ip}`),
].join('\n');

const config = `
[req]
distinguished_name = dn
x509_extensions = v3
prompt = no

[dn]
CN = carmon-dev-broker
O = CarMon Dev
OU = Local Development

[v3]
basicConstraints = critical,CA:TRUE
keyUsage = critical,digitalSignature,keyEncipherment,keyCertSign
extendedKeyUsage = serverAuth
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid:always,issuer
subjectAltName = @alt

[alt]
${altNames}
`;

const configPath = path.join(certDir, 'openssl.cnf');
writeFileSync(configPath, config);

execFileSync(
  'openssl',
  [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-sha256',
    '-keyout',
    path.join(certDir, 'carmon-dev.key'),
    '-out',
    path.join(certDir, 'carmon-dev.crt'),
    '-days',
    '825',
    '-nodes',
    '-config',
    configPath,
  ],
  { stdio: 'inherit' },
);

console.log(`[certs] Generated self-signed CA certificate in ${certDir}`);
console.log(`[certs]   crt: ${path.join(certDir, 'carmon-dev.crt')}`);
console.log(`[certs]   key: ${path.join(certDir, 'carmon-dev.key')}`);
console.log(`[certs]   SAN IPs: ${ips.join(', ')}`);
