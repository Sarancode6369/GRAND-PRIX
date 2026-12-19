import * as THREE from 'three';

/*
 * Procedural helicopter model, built from cheap primitives shared across
 * both helicopters. Rotor and propeller pivots are kept as their own
 * THREE.Group so a controller can spin them independently of the body.
 */

// Fuselage profile lathed around the long (X) axis: nose taper, a wide cabin
// belly and a narrowing boom root, giving a real aircraft-like silhouette
// instead of a plain capsule. Built once, shared by every helicopter.
const fuselageProfile = [
  [0.0, -1.7], [0.55, -1.55], [0.92, -1.1], [1.0, -0.35], [0.98, 0.3],
  [0.8, 0.95], [0.5, 1.35], [0.22, 1.5], [0.0, 1.55],
].map(([r, y]) => new THREE.Vector2(r, y));
const bodyGeometry = new THREE.LatheGeometry(fuselageProfile, 14)
  .rotateZ(Math.PI / 2)
  .rotateX(Math.PI / 2);
const cockpitGeometry = new THREE.SphereGeometry(1, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55);
const windowStripGeometry = new THREE.BoxGeometry(1.5, 0.42, 0.03);
const mastGeometry = new THREE.CylinderGeometry(0.1, 0.13, 0.45, 8);
const boomGeometry = new THREE.CylinderGeometry(0.2, 0.38, 4.4, 8).rotateZ(Math.PI / 2);
const finGeometry = new THREE.BoxGeometry(0.1, 1.05, 0.85);
const stabilizerGeometry = new THREE.BoxGeometry(0.75, 0.06, 0.32);
const skidGeometry = new THREE.BoxGeometry(3.4, 0.1, 0.1);
const strutGeometry = new THREE.CylinderGeometry(0.045, 0.045, 1.05, 6);
const hubGeometry = new THREE.CylinderGeometry(0.17, 0.17, 0.26, 8);
const bladeGeometry = new THREE.BoxGeometry(4.4, 0.05, 0.26);
const bladeTipGeometry = new THREE.BoxGeometry(0.55, 0.055, 0.27);
const tailBladeGeometry = new THREE.BoxGeometry(0.05, 0.82, 0.11);
const navLightGeometry = new THREE.SphereGeometry(0.1, 6, 6);

// Aircraft fly well above the floodlights, where the scene's downward-aimed
// lights barely reach. A faint self-illumination (emissive, not a real light)
// keeps the silhouette readable against the night sky without costing any
// extra draw calls or lights — the same trick as the city's lit windows.
const darkMaterial = new THREE.MeshStandardMaterial({
  color: 0x14161c, roughness: 0.6, metalness: 0.25, emissive: 0x11141f, emissiveIntensity: 0.9,
});
const glassMaterial = new THREE.MeshStandardMaterial({
  color: 0x1a2430, roughness: 0.1, metalness: 0.2, transparent: true, opacity: 0.55,
  emissive: 0x25405f, emissiveIntensity: 0.6,
});
const bladeMaterial = new THREE.MeshStandardMaterial({
  color: 0x0c0d10, roughness: 0.55, emissive: 0x15171d, emissiveIntensity: 0.8,
});
const bladeTipMaterial = new THREE.MeshStandardMaterial({
  color: 0xd8dde4, roughness: 0.4, emissive: 0x8a909c, emissiveIntensity: 0.5,
});
const redMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff2a2a).multiplyScalar(1.8) });
const greenMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x2bff6a).multiplyScalar(1.6) });
const whiteMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffffff).multiplyScalar(1.8) });
const bodyMaterialCache = new Map();
function bodyMaterial(accent) {
  if (!bodyMaterialCache.has(accent)) {
    bodyMaterialCache.set(accent, new THREE.MeshStandardMaterial({
      color: accent, roughness: 0.4, metalness: 0.4,
      emissive: new THREE.Color(accent).multiplyScalar(0.55), emissiveIntensity: 0.8,
    }));
  }
  return bodyMaterialCache.get(accent);
}

/**
 * Builds one helicopter. `searchlight: true` adds a real SpotLight plus a
 * free-standing target object the controller re-aims every frame — the
 * target is NOT parented to the (rotating, moving) helicopter group, so the
 * caller must add it to a static parent and set its world position.
 */
export function buildHelicopter({ accent = 0xff3344, searchlight = false } = {}) {
  const group = new THREE.Group();

  const body = new THREE.Mesh(bodyGeometry, bodyMaterial(accent));
  group.add(body);

  const cockpit = new THREE.Mesh(cockpitGeometry, glassMaterial);
  cockpit.rotation.z = Math.PI / 2;
  cockpit.position.set(1.65, 0.05, 0);
  group.add(cockpit);

  // Cabin window strip running back from the cockpit bubble, continuing the
  // glazed-canopy look along the fuselage sides.
  for (const side of [-1, 1]) {
    const strip = new THREE.Mesh(windowStripGeometry, glassMaterial);
    strip.position.set(0.1, 0.18, side * 0.97);
    strip.rotation.x = Math.PI / 2;
    group.add(strip);
  }

  const boom = new THREE.Mesh(boomGeometry, darkMaterial);
  boom.position.set(-3.1, 0.08, 0);
  group.add(boom);

  const fin = new THREE.Mesh(finGeometry, darkMaterial);
  fin.position.set(-5.1, 0.5, 0);
  group.add(fin);

  const stabilizer = new THREE.Mesh(stabilizerGeometry, darkMaterial);
  stabilizer.position.set(-4.75, 0.08, 0);
  group.add(stabilizer);

  const mast = new THREE.Mesh(mastGeometry, darkMaterial);
  mast.position.set(0.15, 0.78, 0);
  group.add(mast);

  for (const side of [-1, 1]) {
    const skid = new THREE.Mesh(skidGeometry, darkMaterial);
    skid.position.set(0, -1.25, side * 0.85);
    group.add(skid);
    for (const end of [-1, 1]) {
      const strut = new THREE.Mesh(strutGeometry, darkMaterial);
      strut.position.set(end * 1.05, -0.7, side * 0.85);
      strut.rotation.z = end * 0.35;
      group.add(strut);
    }
  }

  const mainRotor = new THREE.Group();
  mainRotor.position.set(0.15, 1.1, 0);
  mainRotor.add(new THREE.Mesh(hubGeometry, darkMaterial));
  for (let i = 0; i < 4; i++) {
    const blade = new THREE.Mesh(bladeGeometry, bladeMaterial);
    blade.rotation.y = (i / 4) * Math.PI * 2;
    mainRotor.add(blade);
    const tip = new THREE.Mesh(bladeTipGeometry, bladeTipMaterial);
    tip.position.copy(blade.position).add(new THREE.Vector3(2.15, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), blade.rotation.y));
    tip.rotation.y = blade.rotation.y;
    mainRotor.add(tip);
  }
  group.add(mainRotor);

  const tailRotor = new THREE.Group();
  tailRotor.position.set(-5.1, 0.28, 0.42);
  for (let i = 0; i < 2; i++) {
    const blade = new THREE.Mesh(tailBladeGeometry, bladeMaterial);
    blade.rotation.x = (i / 2) * Math.PI * 2;
    tailRotor.add(blade);
  }
  group.add(tailRotor);

  const navLights = {
    red: new THREE.Mesh(navLightGeometry, redMaterial),
    green: new THREE.Mesh(navLightGeometry, greenMaterial),
    white: new THREE.Mesh(navLightGeometry, whiteMaterial),
  };
  navLights.red.position.set(0.25, -0.08, -1.1); // port side
  navLights.green.position.set(0.25, -0.08, 1.1); // starboard side
  navLights.white.position.set(-5.3, 0.55, 0); // tail strobe
  group.add(navLights.red, navLights.green, navLights.white);

  let spot = null;
  let spotTarget = null;
  if (searchlight) {
    spot = new THREE.SpotLight(0xf5f8ff, 70, 230, 0.32, 0.6, 1.7);
    spot.position.set(0, -1.3, 0);
    spotTarget = new THREE.Object3D();
    spot.target = spotTarget;
    group.add(spot);
  }

  return { group, mainRotor, tailRotor, navLights, spot, spotTarget };
}
