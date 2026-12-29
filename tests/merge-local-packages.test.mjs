import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'soryos-apt-merge-test-'));
const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../tools/merge-local-packages.mjs');
const suite = path.join(root, 'suite');
const packages = path.join(root, 'packages');
const assetMap = path.join(root, 'asset-map.json');

function stanza(pkg, version, arch) {
  return `Package: ${pkg}\nVersion: ${version}\nArchitecture: ${arch}\nDescription: test ${pkg}\nFilename: pool/main/${pkg[0]}/${pkg}/${pkg}_${version}_${arch}.deb\nSize: 1\nSHA256: ${'a'.repeat(64)}`;
}

function makeDeb(pkg, version, arch, filename) {
  const tree = path.join(root, `${pkg}-${arch}`);
  fs.mkdirSync(path.join(tree, 'DEBIAN'), { recursive: true });
  fs.mkdirSync(path.join(tree, 'usr/share', pkg), { recursive: true });
  fs.writeFileSync(path.join(tree, 'DEBIAN/control'),
    `Package: ${pkg}\nVersion: ${version}\nArchitecture: ${arch}\nMaintainer: SoryOS Tests <test@example.invalid>\nDescription: test local package\n`);
  fs.writeFileSync(path.join(tree, 'usr/share', pkg, 'marker'), 'SoryOS local package\n');
  const out = spawnSync('dpkg-deb', ['--root-owner-group', '--build', tree, filename], { encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
}

try {
  fs.mkdirSync(packages);
  for (const arch of ['amd64', 'arm64']) {
    const dir = path.join(suite, 'main', `binary-${arch}`);
    fs.mkdirSync(dir, { recursive: true });
    const oldArch = arch;
    fs.writeFileSync(path.join(dir, 'Packages'), [
      stanza('lordos', '0.8.10.5', oldArch),
      stanza('unrelated', '1.0', oldArch),
    ].join('\n\n') + '\n');
  }

  const deb = path.join(packages, 'lordos_0.8.10.6_amd64.deb');
  makeDeb('lordos', '0.8.10.6', 'amd64', deb);
  fs.writeFileSync(assetMap, JSON.stringify({ assets: {} }));

  const result = spawnSync(process.execPath, [script,
    '--suite', suite, '--packages', packages, '--asset-map', assetMap,
    '--release-tag', 'soryos-local-0.8.10.6-1',
  ], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);

  const amd64 = fs.readFileSync(path.join(suite, 'main/binary-amd64/Packages'), 'utf8');
  assert.match(amd64, /^Package: lordos\nVersion: 0\.8\.10\.6$/m);
  assert.doesNotMatch(amd64, /^Package: lordos\nVersion: 0\.8\.10\.5$/m);
  assert.match(amd64, /^Package: unrelated\nVersion: 1\.0$/m);

  // Do not remove an upstream architecture that this SoryOS release does not provide.
  const arm64 = fs.readFileSync(path.join(suite, 'main/binary-arm64/Packages'), 'utf8');
  assert.match(arm64, /^Package: lordos\nVersion: 0\.8\.10\.5$/m);
  assert.match(arm64, /^Package: unrelated\nVersion: 1\.0$/m);

  const map = JSON.parse(fs.readFileSync(assetMap, 'utf8'));
  assert.equal(map.assets['pool/main/l/lordos/lordos_0.8.10.6_amd64.deb'],
    'https://github.com/SoryOS-org/soryos-apt/releases/download/soryos-local-0.8.10.6-1/lordos_0.8.10.6_amd64.deb');
  assert.ok(fs.existsSync(path.join(suite, 'main/binary-amd64/Packages.xz')));
  console.log('local package merge test passed');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
