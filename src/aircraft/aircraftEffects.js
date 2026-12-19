import * as THREE from 'three';

/*
 * Small visual helpers shared by helicopters and drones: the searchlight's
 * visible beam (the same soft-edged cone trick used elsewhere in the
 * lighting/fireworks modules) and a cheap strobe helper for nav lights.
 * Geometry here is created once per call site and reused every frame —
 * nothing in this module allocates per frame.
 */

const UP = new THREE.Vector3(0, 1, 0);
const coneGeometry = new THREE.ConeGeometry(1, 1, 16, 1, true).translate(0, -0.5, 0);
const direction = new THREE.Vector3();

function beamMaterial(color, strength) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide,
    uniforms: { uColor: { value: new THREE.Color(color) }, uStrength: { value: strength } },
    vertexShader: `
      varying float vAlong; varying vec3 vNormal2; varying vec3 vView;
      void main() {
        vAlong = -position.y;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormal2 = normalize(normalMatrix * normal);
        vView = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec3 uColor; uniform float uStrength;
      varying float vAlong; varying vec3 vNormal2; varying vec3 vView;
      void main() {
        float edge = pow(abs(dot(normalize(vNormal2), normalize(vView))), 2.0);
        float fade = pow(1.0 - clamp(vAlong, 0.0, 1.0), 1.6);
        gl_FragColor = vec4(uColor, uStrength * edge * fade);
      }`,
  });
}

/** A soft, additive cone standing in for a visible searchlight beam. */
export function createSearchBeam(color = 0xeaf2ff, strength = 0.2) {
  const mesh = new THREE.Mesh(coneGeometry, beamMaterial(color, strength));
  mesh.frustumCulled = false;
  function update(from, to) {
    mesh.position.copy(from);
    const length = Math.max(from.distanceTo(to), 1);
    mesh.scale.set(length * 0.085, length, length * 0.085);
    direction.copy(to).sub(from).normalize();
    mesh.quaternion.setFromUnitVectors(UP, direction.clone().negate());
  }
  return { mesh, update };
}

/** True for `duty` of every 1/hz-second cycle — a cheap strobe for nav lights. */
export function blink(time, hz, duty = 0.5, phase = 0) {
  return ((time * hz + phase) % 1) < duty;
}
