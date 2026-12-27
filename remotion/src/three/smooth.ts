import { createContext } from "react";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

/**
 * The smooth_3d style: the low-poly library's own shapes, refined as they are
 * drawn. Sets and figures stay written once; kit's <M> swaps each geometry and
 * material for a smooth one inside this context.
 */
export const Smooth = createContext(false);

const geometries = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
export function smoothGeometry(g: THREE.BufferGeometry): THREE.BufferGeometry {
  let out = geometries.get(g);
  if (!out) {
    out = g.userData.keepShape ? g : refine(g);
    geometries.set(g, out);
  }
  return out;
}

function refine(g: THREE.BufferGeometry): THREE.BufferGeometry {
  if (g instanceof THREE.BoxGeometry) {
    const { width: w, height: h, depth: d } = g.parameters;
    return new RoundedBoxGeometry(w, h, d, 3, Math.min(w, h, d) * 0.25);
  }
  // three or four sides is a shape (a roof, a crown point, a grass blade), not a rough circle: kept
  // ConeGeometry extends CylinderGeometry but names its size differently, so it comes first
  if (g instanceof THREE.ConeGeometry) {
    const p = g.parameters as unknown as { radius: number; height: number; radialSegments: number; openEnded: boolean };
    return p.radialSegments <= 4 ? g : new THREE.ConeGeometry(p.radius, p.height, 32, 1, p.openEnded);
  }
  if (g instanceof THREE.CylinderGeometry) {
    const p = g.parameters;
    return p.radialSegments <= 4 ? g : new THREE.CylinderGeometry(p.radiusTop, p.radiusBottom, p.height, 32, 1, p.openEnded);
  }
  if (g instanceof THREE.IcosahedronGeometry || g instanceof THREE.DodecahedronGeometry) {
    return new THREE.SphereGeometry(g.parameters.radius, 32, 20);
  }
  if (g instanceof THREE.SphereGeometry) {
    const p = g.parameters;
    return new THREE.SphereGeometry(p.radius, 32, 20, p.phiStart, p.phiLength, p.thetaStart, p.thetaLength);
  }
  if (g instanceof THREE.TorusGeometry) {
    const p = g.parameters;
    return new THREE.TorusGeometry(p.radius, p.tube, 16, 48, p.arc);
  }
  return g;
}

const materials = new WeakMap<THREE.Material, THREE.Material>();
export function smoothMaterial(m: THREE.Material): THREE.Material {
  if (!(m instanceof THREE.MeshStandardMaterial) || !m.flatShading) return m;
  let out = materials.get(m);
  if (!out) {
    const soft = m.clone();
    soft.flatShading = false;
    soft.roughness = m.roughness * 0.7;
    materials.set(m, (out = soft));
  }
  return out;
}
