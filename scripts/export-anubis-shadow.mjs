import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

// GLTFExporter uses the browser FileReader API. This small shim lets the same
// official exporter run in Node for this geometry-only asset.
globalThis.FileReader ??= class FileReader {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onload?.({ target: this });
    this.onloadend?.({ target: this });
  }

  async readAsDataURL(blob) {
    const bytes = Buffer.from(await blob.arrayBuffer());
    this.result = `data:${blob.type || 'application/octet-stream'};base64,${bytes.toString('base64')}`;
    this.onload?.({ target: this });
    this.onloadend?.({ target: this });
  }
};

const scene = new THREE.Scene();
scene.name = 'Anubis Shadow';

const bodyMat = new THREE.MeshStandardMaterial({
  color: '#0b0608', roughness: 0.85, metalness: 0.2, emissive: '#1c0208', emissiveIntensity: 0.6,
});
const headMat = new THREE.MeshStandardMaterial({ color: '#12090d', roughness: 0.7, metalness: 0.3 });
const muzzleMat = new THREE.MeshStandardMaterial({ color: '#170b10', roughness: 0.7 });
const earMat = new THREE.MeshStandardMaterial({ color: '#1a0d12', roughness: 0.6 });
const goldMat = new THREE.MeshStandardMaterial({ color: '#dca83b', metalness: 0.78, roughness: 0.26, emissive: '#593408', emissiveIntensity: 0.25 });
const eyeMat = new THREE.MeshStandardMaterial({ color: '#ff1744', emissive: '#ff002b', emissiveIntensity: 3 });

const ghost = new THREE.Group();
ghost.name = 'Anubis Shadow';

function addMesh(name, geometry, material, position, rotation = [0, 0, 0]) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.position.set(...position);
  mesh.rotation.set(...rotation);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  ghost.add(mesh);
  return mesh;
}

// Proportions and primitive geometry match the in-game Anubis Shadow.
addMesh('Shadow Cloaked Body', new THREE.ConeGeometry(0.24, 0.9, 12), bodyMat, [0, -0.05, 0]);
addMesh('Jackal Head', new THREE.BoxGeometry(0.18, 0.2, 0.2), headMat, [0, 0.36, 0.02]);
addMesh('Jackal Snout', new THREE.BoxGeometry(0.1, 0.1, 0.16), muzzleMat, [0, 0.32, 0.16]);
addMesh('Left Jackal Ear', new THREE.ConeGeometry(0.035, 0.22, 4), earMat, [-0.065, 0.54, 0], [0, 0, 0.08]);
addMesh('Right Jackal Ear', new THREE.ConeGeometry(0.035, 0.22, 4), earMat, [0.065, 0.54, 0], [0, 0, -0.08]);
addMesh('Golden Anubis Collar', new THREE.TorusGeometry(0.14, 0.022, 8, 16), goldMat, [0, 0.22, 0], [Math.PI / 2, 0, 0]);
addMesh('Left Crimson Eye', new THREE.SphereGeometry(0.024, 8, 8), eyeMat, [-0.048, 0.38, 0.13]);
addMesh('Right Crimson Eye', new THREE.SphereGeometry(0.024, 8, 8), eyeMat, [0.048, 0.38, 0.13]);
addMesh('Stun Halo', new THREE.TorusGeometry(0.22, 0.02, 8, 20), new THREE.MeshStandardMaterial({ color: '#fff59d', emissive: '#ffd600', emissiveIntensity: 2.5 }), [0, 0.65, 0], [Math.PI / 2, 0, 0]);
ghost.add(new THREE.PointLight('#ff1744', 1.6, 3.4, 2));
ghost.position.y = 0.58;
scene.add(ghost);

const keyLight = new THREE.DirectionalLight('#ffe1a0', 2.5);
keyLight.position.set(2, 4, 3);
scene.add(keyLight);

const output = resolve(dirname(fileURLToPath(import.meta.url)), '../public/models/anubis-shadow.glb');
const bytes = await new GLTFExporter().parseAsync(scene, { binary: true, onlyVisible: true });
await mkdir(dirname(output), { recursive: true });
await writeFile(output, Buffer.from(bytes));
console.log(`Wrote ${output} (${bytes.byteLength} bytes)`);
