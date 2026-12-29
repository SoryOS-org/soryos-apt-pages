#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';

function opt(name) { const i = process.argv.indexOf(name); if (i < 0 || !process.argv[i + 1]) throw new Error(`${name} is required`); return process.argv[i + 1]; }
const suite = path.resolve(opt('--suite'));
const debDir = path.resolve(opt('--packages'));
const mapPath = path.resolve(opt('--asset-map'));
const tag = opt('--release-tag');
if (!/^[A-Za-z0-9._-]+$/.test(tag)) throw new Error('invalid package release tag');
const map = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
const debs = fs.readdirSync(debDir).filter(x => x.endsWith('.deb')).sort().map(x => path.join(debDir, x));
if (!debs.length) throw new Error('package release contains no .deb files');
function control(file) {
  const r = spawnSync('dpkg-deb', ['-f', file], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`dpkg-deb failed for ${file}: ${r.stderr}`);
  const out = new Map(); let current = '';
  for (const line of r.stdout.replace(/\r/g, '').split('\n')) {
    if (/^[ \t]/.test(line) && current) out.set(current, `${out.get(current)}\n${line}`);
    else { const m = /^([A-Za-z0-9-]+):[ \t]*(.*)$/.exec(line); if (m) { current = m[1]; out.set(current, m[2]); } }
  }
  for (const k of ['Package','Version','Architecture','Description']) if (!out.has(k)) throw new Error(`${file}: missing ${k}`);
  return out;
}
function digest(file, algorithm) { return crypto.createHash(algorithm).update(fs.readFileSync(file)).digest('hex'); }
function parsePackages(text) { return text.trim().split(/\n\n+/).filter(Boolean).map(block => {
  const m = /^Package: ([^\n]+)\n/.exec(block); const a = /^Architecture: ([^\n]+)\n/m.exec(block); const v = /^Version: ([^\n]+)\n/m.exec(block);
  if (!m || !a || !v) throw new Error('existing Packages index has a malformed stanza');
  return { block, package: m[1], architecture: a[1], key: `${m[1]}\0${a[1]}\0${v[1]}` };
}); }
function makeBlock(fields, file, filename) {
  let block = '';
  for (const [k,v] of fields) if (!['Filename','Size','MD5sum','SHA1','SHA256','SHA512'].includes(k)) block += `${k}: ${v}\n`;
  const bytes = fs.readFileSync(file);
  block += `Filename: ${filename}\nSize: ${bytes.length}\nMD5sum: ${crypto.createHash('md5').update(bytes).digest('hex')}\nSHA1: ${crypto.createHash('sha1').update(bytes).digest('hex')}\nSHA256: ${crypto.createHash('sha256').update(bytes).digest('hex')}\nSHA512: ${crypto.createHash('sha512').update(bytes).digest('hex')}\n`;
  return block.trimEnd();
}
for (const arch of ['amd64','arm64']) {
  const index = path.join(suite, 'main', `binary-${arch}`, 'Packages');
  const local = debs.map(file => ({ file, fields: control(file) }))
    .filter(({ fields }) => fields.get('Architecture') === arch || fields.get('Architecture') === 'all');
  // This suite mirrors LordOS too. For a package SoryOS publishes for this
  // architecture, remove the upstream records before adding the SoryOS builds;
  // otherwise a higher LordOS version can become APT's candidate and replace
  // SoryOS branding. Keep unrelated mirror packages and unsupported arches.
  const owned = new Set(local.map(({ fields }) => fields.get('Package')));
  let entries = parsePackages(fs.readFileSync(index, 'utf8')).filter(entry => !owned.has(entry.package));
  const byKey = new Map(entries.map((e,i) => [e.key,i]));
  for (const { file, fields } of local) {
    const pkgArch = fields.get('Architecture');
    const filename = `pool/main/${fields.get('Package')[0]}/${fields.get('Package')}/${path.basename(file)}`;
    const block = makeBlock(fields, file, filename);
    const key = `${fields.get('Package')}\0${pkgArch}\0${fields.get('Version')}`;
    if (byKey.has(key)) entries[byKey.get(key)] = { block, key };
    else { byKey.set(key, entries.length); entries.push({ block, key }); }
    map.assets[filename] = `https://github.com/SoryOS-org/soryos-apt/releases/download/${tag}/${encodeURIComponent(path.basename(file))}`;
  }
  entries.sort((a,b) => {
    const field = (s,k) => new RegExp(`^${k}: ([^\\n]+)`, 'm').exec(s)?.[1] || '';
    return field(a.block,'Package').localeCompare(field(b.block,'Package')) || field(a.block,'Version').localeCompare(field(b.block,'Version')) || field(a.block,'Architecture').localeCompare(field(b.block,'Architecture'));
  });
  const text = `${entries.map(e=>e.block).join('\n\n')}\n`;
  fs.writeFileSync(index, text);
  fs.writeFileSync(`${index}.gz`, zlib.gzipSync(text, { level: 9, mtime: 0 }));
  const xz = spawnSync('xz', ['-9e', '-c'], { input: text });
  if (xz.status !== 0) throw new Error(`xz failed for ${index}: ${xz.stderr}`);
  fs.writeFileSync(`${index}.xz`, xz.stdout);
  console.log(`${arch}: ${entries.length} package records`);
}
map.packageFileCount = Object.keys(map.assets).length;
map.localPackageRelease = tag;
fs.writeFileSync(mapPath, `${JSON.stringify(map, null, 2)}\n`);
console.log(`merged ${debs.length} local packages from ${tag}`);
