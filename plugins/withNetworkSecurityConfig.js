/**
 * Config plugin: make the app trust the CarMon dev CA over TLS.
 *
 * React Native's WebSocket (OkHttp on Android) only trusts certificates that
 * are anchored in the app's trust store. A self-signed dev cert is not, and
 * `rejectUnauthorized: false` is a Node-only option that RN ignores. Without
 * this plugin a `wss://<lan-ip>:9001/mqtt` connection fails on the device.
 *
 * What it does during `expo prebuild`:
 *   1. Copies `scripts/certs/carmon-dev.crt` into `android/app/src/main/res/raw/carmon_ca.pem`
 *   2. Writes `android/app/src/main/res/xml/network_security_config.xml`
 *      which trusts system CAs, user-installed CAs, and the bundled CA.
 *   3. Points `AndroidManifest.xml` at that config.
 *
 * Options:
 *   { "cleartext": true }  -> allow ws:// (cleartext) as well. Default: false.
 *
 * NOTE: config plugins only run for native builds (`expo prebuild` /
 * `expo run:android` / EAS). They have no effect inside Expo Go.
 */

const { withAndroidManifest, withDangerousMod } = require('@expo/config-plugins');
const fs = require('node:fs');
const path = require('node:path');

const CA_SOURCE = path.join(__dirname, '..', 'scripts', 'certs', 'carmon-dev.crt');

function writeNetworkSecurityConfig(config, cleartext) {
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const projectRoot = cfg.modRequest.platformProjectRoot;
      const resXmlDir = path.join(projectRoot, 'app', 'src', 'main', 'res', 'xml');
      const resRawDir = path.join(projectRoot, 'app', 'src', 'main', 'res', 'raw');
      fs.mkdirSync(resXmlDir, { recursive: true });
      fs.mkdirSync(resRawDir, { recursive: true });

      const anchors = [
        '      <certificates src="system" />',
        '      <certificates src="user" />',
      ];

      if (fs.existsSync(CA_SOURCE)) {
        fs.copyFileSync(CA_SOURCE, path.join(resRawDir, 'carmon_ca.pem'));
        anchors.push('      <certificates src="@raw/carmon_ca" />');
      } else {
        console.warn(
          '[withNetworkSecurityConfig] scripts/certs/carmon-dev.crt not found — ' +
            'run `node scripts/generate-certs.mjs` first. Falling back to system+user CAs only.',
        );
      }

      const xml = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="${cleartext ? 'true' : 'false'}">
    <trust-anchors>
${anchors.join('\n')}
    </trust-anchors>
  </base-config>
</network-security-config>
`;

      fs.writeFileSync(path.join(resXmlDir, 'network_security_config.xml'), xml, 'utf8');
      return cfg;
    },
  ]);
}

function referenceConfigInManifest(config) {
  return withAndroidManifest(config, (cfg) => {
    const application = cfg.modResults.manifest.application?.[0];
    if (application) {
      application.$['android:networkSecurityConfig'] = '@xml/network_security_config';
    }
    return cfg;
  });
}

module.exports = function withNetworkSecurityConfig(config, options = {}) {
  const cleartext = options.cleartext === true;
  config = writeNetworkSecurityConfig(config, cleartext);
  config = referenceConfigInManifest(config);
  return config;
};
