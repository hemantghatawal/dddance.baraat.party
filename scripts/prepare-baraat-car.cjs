// Usage: node scripts/prepare-baraat-car.cjs source.glb [output.glb]
// Uses this project's Three.js so asset preparation needs no npm dependencies.
const fs = require('node:fs');
const path = require('node:path');
global.THREE = require('../lib/r119/three.min.js');
global.window = global;
eval(fs.readFileSync(path.join(__dirname, '../lib/r119/GLTFLoader.js'), 'utf8'));
const source = process.argv[2];
if (!source) throw new Error('Pass the original converted car GLB as the first argument.');
const output = process.argv[3] || path.join(__dirname, '../models/baraat-car/baraat-car.glb');
const bytes = fs.readFileSync(source);
new THREE.GLTFLoader().parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '', prepare, error => { throw error; });

function prepare(gltf) {
  const car = gltf.scene.getObjectByName('group_18');
  if (!car) throw new Error('Expected the band truck assembly named group_18.');
  gltf.scene.updateMatrixWorld(true);
  // The converter left POSITION min/max in a different coordinate system.
  car.traverse(part => { if (part.isMesh) part.geometry.computeBoundingBox(); });
  const bounds = new THREE.Box3().setFromObject(car);
  const center = bounds.getCenter(new THREE.Vector3());
  const scale = 2.8 / bounds.getSize(new THREE.Vector3()).x;
  const origin = new THREE.Vector3(center.x, bounds.min.y, center.z);
  const wheels = [
    ['wheel-front-right', 'Node938'], ['wheel-rear-right', 'Node939'],
    ['wheel-front-left', 'Node941'], ['wheel-rear-left', 'Node942']
  ].map(([name, node]) => {
    const tire = car.getObjectByName(node);
    if (!tire) throw new Error(`Missing tire ${node}`);
    const box = new THREE.Box3().setFromObject(tire);
    return { name, center: box.getCenter(new THREE.Vector3()), radius: box.getSize(new THREE.Vector3()).x / 2, count: 0 };
  });
  const parts = Array.from({ length: 5 }, () => new Map());
  const materials = [], materialKeys = new Map();
  const position = new THREE.Vector3(), normal = new THREE.Vector3();
  car.traverse(mesh => {
    if (!mesh.isMesh) return;
    const geometry = mesh.geometry;
    if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
    const pos = geometry.getAttribute('position'), normals = geometry.getAttribute('normal');
    // A whole mesh must fit a tire's cylinder. This keeps nearby fenders on the body.
    let wheelIndex = wheels.findIndex(wheel => {
      for (let i = 0; i < pos.count; i++) {
        position.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).sub(wheel.center);
        if (Math.hypot(position.x, position.y) > wheel.radius + 0.15 || Math.abs(position.z) > 5.1) return false;
      }
      return true;
    });
    const partIndex = wheelIndex + 1;
    if (wheelIndex >= 0) wheels[wheelIndex].count++;
    const material = mesh.material;
    if (Array.isArray(material) || material.map) throw new Error('Unexpected multi-material or textured mesh; review preparation before exporting.');
    const definition = {
      pbrMetallicRoughness: { baseColorFactor: [...material.color.toArray(), material.opacity], metallicFactor: material.metalness || 0, roughnessFactor: material.roughness ?? 1 },
      doubleSided: material.side === THREE.DoubleSide
    };
    if (material.transparent) definition.alphaMode = 'BLEND';
    const key = JSON.stringify(definition);
    if (!materialKeys.has(key)) { materialKeys.set(key, materials.length); materials.push(definition); }
    const materialIndex = materialKeys.get(key);
    if (!parts[partIndex].has(materialIndex)) parts[partIndex].set(materialIndex, { positions: [], normals: [], indices: [] });
    const merged = parts[partIndex].get(materialIndex), offset = merged.positions.length / 3;
    const pivot = wheelIndex >= 0 ? wheels[wheelIndex].center : origin;
    const normalMatrix = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
    for (let i = 0; i < pos.count; i++) {
      position.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).sub(pivot).multiplyScalar(scale);
      normal.fromBufferAttribute(normals, i).applyMatrix3(normalMatrix).normalize();
      merged.positions.push(...position.toArray()); merged.normals.push(...normal.toArray());
    }
    const index = geometry.index;
    for (let i = 0; i < (index ? index.count : pos.count); i++) merged.indices.push(offset + (index ? index.getX(i) : i));
  });
  if (wheels.some(w => w.count < 2)) throw new Error('Wheel separation did not capture complete wheel assemblies.');
  const document = { asset: { version: '2.0', generator: 'baraat-car preparation script' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'baraat-car', children: [1,2,3,4,5] }], meshes: [], materials, accessors: [], bufferViews: [], buffers: [] };
  const chunks = []; let byteLength = 0;
  function accessor(values, indices = false) {
    const typed = indices ? new Uint32Array(values) : new Float32Array(values);
    const buffer = Buffer.from(typed.buffer), view = document.bufferViews.length;
    document.bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: buffer.length, target: indices ? 34963 : 34962 });
    chunks.push(buffer); byteLength += buffer.length;
    const spec = { bufferView: view, componentType: indices ? 5125 : 5126, count: values.length / (indices ? 1 : 3), type: indices ? 'SCALAR' : 'VEC3' };
    if (!indices) {
      spec.min = [Infinity,Infinity,Infinity]; spec.max = [-Infinity,-Infinity,-Infinity];
      typed.forEach((v,i) => {spec.min[i%3] = Math.min(spec.min[i%3],v); spec.max[i%3] = Math.max(spec.max[i%3],v);});
    }
    document.accessors.push(spec); return document.accessors.length - 1;
  }
  parts.forEach((batches, i) => {
    // Reuse identical vertices within each material batch without changing its shape.
    for (const data of batches.values()) {
      const unique = new Map(), remap = [], positions = [], normals = [];
      for (let v = 0; v < data.positions.length / 3; v++) {
        const p = data.positions.slice(v*3,v*3+3).map(Math.fround);
        const n = data.normals.slice(v*3,v*3+3).map(Math.fround);
        const key = [...p,...n].join(',');
        if (!unique.has(key)) { unique.set(key,positions.length/3); positions.push(...p); normals.push(...n); }
        remap.push(unique.get(key));
      }
      data.positions = positions; data.normals = normals;
      data.indices = data.indices.map(v => remap[v]);
    }
    const name = i === 0 ? 'body' : wheels[i-1].name;
    const node = { name, mesh: i };
    if (i > 0) {
      node.translation = wheels[i-1].center.clone().sub(origin).multiplyScalar(scale).toArray();
      node.extras = { wheelRadius: wheels[i-1].radius * scale };
    }
    document.nodes.push(node);
    document.meshes.push({ name, primitives: Array.from(batches, ([material, data]) => ({ attributes: { POSITION: accessor(data.positions), NORMAL: accessor(data.normals) }, indices: accessor(data.indices, true), material })) });
  });
  document.buffers.push({ byteLength });
  let json = Buffer.from(JSON.stringify(document));
  json = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 32)]);
  const binary = Buffer.concat(chunks), header = Buffer.alloc(20), binHeader = Buffer.alloc(8);
  header.writeUInt32LE(0x46546c67,0); header.writeUInt32LE(2,4); header.writeUInt32LE(28 + json.length + binary.length,8); header.writeUInt32LE(json.length,12); header.writeUInt32LE(0x4e4f534a,16);
  binHeader.writeUInt32LE(binary.length,0); binHeader.writeUInt32LE(0x004e4942,4);
  fs.writeFileSync(output,Buffer.concat([header,json,binHeader,binary]));
  console.log(JSON.stringify({ output, sizeMB: fs.statSync(output).size / 1e6, drawCalls: document.meshes.reduce((n,m)=>n+m.primitives.length,0), wheels: wheels.map(w=>({name:w.name,meshes:w.count,radius:w.radius*scale})) }, null, 2));
}
