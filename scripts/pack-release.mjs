#!/usr/bin/env node
/**
 * Release artifact builder for xjtu-syxt-ppt (used locally and in GitHub Actions release.yml).
 * Produces inside `dist/`:
 *   - xjtu-syxt-ppt-v<version>.zip          (clean 4-item shareable offline package)
 *   - xjtu-syxt-ppt-v<version>.crx          (signed CRX3 package)
 *   - xjtu-syxt-ppt-install.bat             (Windows 1-click installer, CRLF enforced)
 *   - SHA256SUMS.txt                        (SHA-256 checksums for all artifacts)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packCrx3 } from './pack-crx.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, 'extension', 'manifest.json'), 'utf8'));
const version = process.env.RELEASE_VERSION || manifest.version || pkg.version || '1.0.0';
const cleanVersion = String(version).replace(/^v/i, '');

const outDir = path.resolve(rootDir, process.env.OUT_DIR || 'dist');
fs.mkdirSync(outDir, { recursive: true });

// Ensure extension/lib stays synced with web/public
for (const f of ['browser-exporters.js', 'slide-engine.js', 'mp4-webcodecs.js', 'xjtu-rms.js']) {
  const src = path.join(rootDir, 'web', 'public', f);
  const dst = path.join(rootDir, 'extension', 'lib', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, dst);
}

// Enforce CRLF on .bat and LF on .sh
const batSrc = path.join(rootDir, 'installer', 'xjtu-syxt-ppt-install.bat');
const shSrc = path.join(rootDir, 'installer', 'install-extension.sh');
const guideSrc = path.join(rootDir, 'installer', 'install-guide-offline.html');

const batContent = fs.readFileSync(batSrc, 'utf8').replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n/g, '\r\n');
fs.writeFileSync(batSrc, batContent, 'utf8');
const shContent = fs.readFileSync(shSrc, 'utf8').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
fs.writeFileSync(shSrc, shContent, 'utf8');

// Resolve CRX3 signing key (supports CI secret CRX_PRIVATE_KEY, local persistent key, or auto-generated key)
let keyPath = path.resolve(rootDir, '..', '.xjtu-syxt-ppt-crx-key.pem');
let tempKey = false;
if (process.env.CRX_PRIVATE_KEY && process.env.CRX_PRIVATE_KEY.includes('PRIVATE KEY')) {
  keyPath = path.join(outDir, '.ci-crx-key.pem');
  fs.writeFileSync(keyPath, process.env.CRX_PRIVATE_KEY, { mode: 0o600 });
  tempKey = true;
} else if (!fs.existsSync(keyPath)) {
  const legacyKey = path.resolve(rootDir, '..', '.lecture2ppt-crx-key.pem');
  if (fs.existsSync(legacyKey)) keyPath = legacyKey;
}

const zipName = 'xjtu-syxt-ppt.zip';
const crxName = 'xjtu-syxt-ppt.crx';
const batName = 'xjtu-syxt-ppt-install.bat';

const outZip = path.join(outDir, zipName);
const outCrx = path.join(outDir, crxName);
const outBat = path.join(outDir, batName);

const res = packCrx3({
  extensionDir: path.join(rootDir, 'extension'),
  keyPath,
  outCrxPath: outCrx,
  outZipPath: outZip,
  installerFiles: [
    { name: '双击一键安装-Windows.bat', src: batSrc },
    { name: 'macOS一键部署.command', src: shSrc },
    { name: '使用与安装指南.html', src: guideSrc },
  ],
});

if (tempKey) {
  try { fs.unlinkSync(keyPath); } catch {}
}

fs.copyFileSync(batSrc, outBat);

// Write SHA256SUMS.txt
const artifactNames = [zipName, crxName, batName];
const shaLines = artifactNames.map((name) => {
  const hash = crypto.createHash('sha256').update(fs.readFileSync(path.join(outDir, name))).digest('hex');
  return `${hash}  ${name}`;
});
fs.writeFileSync(path.join(outDir, 'SHA256SUMS.txt'), shaLines.join('\n') + '\n', 'utf8');

console.log(`RELEASE_PACKED=TRUE version=${cleanVersion} extId=${res.extId} zipBytes=${res.zipBytes} crxBytes=${res.crxBytes}`);
for (const line of shaLines) console.log(`  ${line}`);
