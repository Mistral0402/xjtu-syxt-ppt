#!/usr/bin/env node
/**
 * Zero-dependency official CRX3 (.crx) packer for Chrome / Edge standalone extensions.
 * Generates a valid CRX3 archive (magic "Cr24", version 3, protobuf CrxFileHeader,
 * RSA-2048 SHA-256 signature over "CRX3 SignedData\0" + header + ZIP) and prints
 * the deterministic 32-character Chrome Extension ID.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createZipBuffer } = require('../src/zip-writer');

// Minimal Protobuf wire encoders (wire type 2 = length-delimited)
function encodeVarint(n) {
  const bytes = [];
  let v = n >>> 0;
  while (v >= 0x80) {
    bytes.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  bytes.push(v);
  return Buffer.from(bytes);
}

function pbBytes(fieldNumber, buf) {
  const tag = (fieldNumber << 3) | 2;
  return Buffer.concat([encodeVarint(tag), encodeVarint(buf.length), buf]);
}

function getOrCreateKeyPair(keyPath) {
  if (fs.existsSync(keyPath)) {
    const privatePem = fs.readFileSync(keyPath, 'utf8');
    const privateKey = crypto.createPrivateKey(privatePem);
    const publicKeyDer = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
    return { privateKey, publicKeyDer };
  }
  fs.mkdirSync(path.dirname(keyPath), { recursive: true });
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  fs.writeFileSync(keyPath, privateKey, { mode: 0o600 });
  return {
    privateKey: crypto.createPrivateKey(privateKey),
    publicKeyDer: Buffer.from(publicKey),
  };
}

function computeCrxId(publicKeyDer) {
  const hash = crypto.createHash('sha256').update(publicKeyDer).digest();
  const crxIdBytes = hash.subarray(0, 16);
  // Chrome Extension ID encodes each nibble as 'a'..'p'
  let extId = '';
  for (const b of crxIdBytes) {
    extId += String.fromCharCode(97 + ((b >> 4) & 0x0f));
    extId += String.fromCharCode(97 + (b & 0x0f));
  }
  return { crxIdBytes, extId };
}

function collectDirEntries(rootDir, prefix = '') {
  const entries = [];
  for (const name of fs.readdirSync(rootDir).sort()) {
    const full = path.join(rootDir, name);
    const st = fs.statSync(full);
    const rel = prefix ? `${prefix}/${name}` : name;
    if (st.isDirectory()) entries.push(...collectDirEntries(full, rel));
    else entries.push({ name: rel, data: fs.readFileSync(full) });
  }
  return entries;
}

export function packCrx3({ extensionDir, keyPath, outCrxPath, outZipPath, installerFiles = [] }) {
  const extEntries = collectDirEntries(extensionDir);
  const extZipBuf = createZipBuffer(extEntries);

  const { privateKey, publicKeyDer } = getOrCreateKeyPair(keyPath);
  const { crxIdBytes, extId } = computeCrxId(publicKeyDer);

  // SignedData { bytes crx_id = 1; }
  const signedHeaderData = pbBytes(1, crxIdBytes);

  // Signature payload: "CRX3 SignedData\x00" + uint32le(signedHeaderData.length) + signedHeaderData + zip
  const prefix = Buffer.from('CRX3 SignedData\x00', 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32LE(signedHeaderData.length, 0);
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(prefix);
  signer.update(lenBuf);
  signer.update(signedHeaderData);
  signer.update(extZipBuf);
  const signature = signer.sign(privateKey);

  // AsymmetricKeyProof { bytes public_key = 1; bytes signature = 2; }
  const proof = Buffer.concat([pbBytes(1, publicKeyDer), pbBytes(2, signature)]);

  // CrxFileHeader { repeated AsymmetricKeyProof sha256_with_rsa = 2; bytes signed_header_data = 10000; }
  const crxHeader = Buffer.concat([pbBytes(2, proof), pbBytes(10000, signedHeaderData)]);

  const magic = Buffer.from('Cr24', 'ascii');
  const versionBuf = Buffer.alloc(4);
  versionBuf.writeUInt32LE(3, 0);
  const headerLenBuf = Buffer.alloc(4);
  headerLenBuf.writeUInt32LE(crxHeader.length, 0);

  const crxBuf = Buffer.concat([magic, versionBuf, headerLenBuf, crxHeader, extZipBuf]);
  fs.mkdirSync(path.dirname(outCrxPath), { recursive: true });
  fs.writeFileSync(outCrxPath, crxBuf);

  // Verify our own RSA-SHA256 signature immediately
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(prefix);
  verifier.update(lenBuf);
  verifier.update(signedHeaderData);
  verifier.update(extZipBuf);
  const verified = verifier.verify(crypto.createPublicKey({ key: publicKeyDer, format: 'der', type: 'spki' }), signature);
  if (!verified) throw new Error('CRX3 signature self-verification failed');

  if (outZipPath) {
    // Build a clean classmate-friendly distribution ZIP:
    // extension files neatly tucked under `extension/` alongside friendly root installer scripts & visual guide!
    const nestUnderExtension = installerFiles.length > 0;
    const zipEntries = [
      ...extEntries.map((e) => ({ name: nestUnderExtension ? `extension/${e.name}` : e.name, data: e.data })),
      ...installerFiles.map((f) => ({ name: f.name, data: fs.readFileSync(f.src) })),
    ];
    fs.writeFileSync(outZipPath, createZipBuffer(zipEntries));
  }

  return { extId, crxBytes: crxBuf.length, zipBytes: outZipPath ? fs.statSync(outZipPath).size : extZipBuf.length, verified };
}

// CLI entrypoint
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const args = process.argv.slice(2);
  const getArg = (flag, def) => {
    const i = args.indexOf(flag);
    return i >= 0 && args[i + 1] ? args[i + 1] : def;
  };
  const extDir = path.resolve(getArg('--ext', 'extension'));
  const keyPath = path.resolve(getArg('--key', path.join('..', '.lecture2ppt-crx-key.pem')));
  const outCrx = path.resolve(getArg('--crx', path.join('..', 'lecture2ppt-v2.1.0.crx')));
  const outZip = getArg('--zip', '');
  const res = packCrx3({
    extensionDir: extDir,
    keyPath,
    outCrxPath: outCrx,
    outZipPath: outZip ? path.resolve(outZip) : '',
  });
  console.log(`CRX3_PACKED=TRUE extId=${res.extId} crxBytes=${res.crxBytes} zipBytes=${res.zipBytes} verified=${res.verified}`);
}
