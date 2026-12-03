// Modela el sillón y las herramientas en Blender (blender/balber_chair.py) y comprime el .glb con meshopt
// (three lo decodifica con MeshoptDecoder). Salida: sites/balber-vip/assets/3d/balber.glb
//   node build-balber-3d.mjs        (BLENDER_PATH o ~/Tools/Blender/... apunta a blender.exe 4.5)
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, weld } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';

const here = import.meta.dirname;
const blender = process.env.BLENDER_PATH ?? join(homedir(), 'Tools/Blender/blender-4.5.15-windows-x64/blender.exe');
const tmp = mkdtempSync(join(tmpdir(), 'balber3d-'));
execFileSync(blender, ['-b', '--factory-startup', '--python-exit-code', '1', '-P', join(here, 'blender/balber_chair.py'), '--', '--out', tmp], { stdio: 'inherit' });

await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(join(tmp, 'balber-raw.glb'));
await doc.transform(weld(), dedup(), prune(), meshopt({ encoder: MeshoptEncoder, level: 'high' }));
const out = resolve(here, '../balber-vip/assets/3d/balber.glb');
mkdirSync(dirname(out), { recursive: true });
await io.write(out, doc);
console.log(`assets/3d/balber.glb: ${(statSync(out).size / 1024).toFixed(1)} KB`);
rmSync(tmp, { recursive: true, force: true });
