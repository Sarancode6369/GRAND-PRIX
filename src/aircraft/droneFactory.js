import * as THREE from 'three';

/*
 * Procedural camera-drone model. All geometry and materials are module-level
 * constants shared by every drone instance — building five of them costs
 * five cheap groups of mesh references, nothing more.
 */

const bodyGeometry = new THREE.BoxGeometry(0.46, 0.16, 0.46);
const hoodGeometry = new THREE.SphereGeometry(0.24, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.5);
const armGeometry = new THREE.CylinderGeometry(0.035, 0.045, 0.62, 6).rotateZ(Math.PI / 2);
const motorGeometry = new THREE.CylinderGeometry(0.07, 0.07, 0.12, 8);
const bladeGeometry = new THREE.BoxGeometry(0.44, 0.015, 0.05);
const gimbalArmGeometry = new THREE.CylinderGeometry(0.025, 0.025, 0.22, 6);
const cameraGeometry = new THREE.BoxGeometry(0.14, 0.14, 0.18);
const lensGeometry = new THREE.SphereGeometry(0.05, 8, 6);
const legGeometry = new THREE.CylinderGeometry(0.02, 0.02, 0.18, 6);
const ledGeometry = new THREE.SphereGeometry(0.035, 6, 6);

// Drones are tiny and fly well above the stadium's downward-facing lights,
// so a faint emissive self-illumination keeps them readable at night instead
// of relying only on their pinprick nav LEDs.
const bodyMaterial = new THREE.MeshStandardMaterial({
  color: 0xe8ecf2, roughness: 0.4, metalness: 0.3, emissive: 0x8891a0, emissiveIntensity: 0.4,
});
const darkMaterial = new THREE.MeshStandardMaterial({
  color: 0x1a1c22, roughness: 0.5, emissive: 0x1a1c22, emissiveIntensity: 0.8,
});
const bladeMaterial = new THREE.MeshStandardMaterial({
  color: 0x0c0d10, roughness: 0.6, transparent: true, opacity: 0.7, emissive: 0x16171c, emissiveIntensity: 0.8,
});
const lensMaterial = new THREE.MeshStandardMaterial({ color: 0x0a1420, roughness: 0.1, metalness: 0.6 });
const redMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff2a2a).multiplyScalar(1.7) });
const greenMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x2bff6a).multiplyScalar(1.5) });
const blueMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x3fb8ff).multiplyScalar(1.6) });

const ARMS = [[0.42, 0.42], [0.42, -0.42], [-0.42, 0.42], [-0.42, -0.42]];

export function buildDrone() {
  const group = new THREE.Group();

  group.add(new THREE.Mesh(bodyGeometry, bodyMaterial));
  const hood = new THREE.Mesh(hoodGeometry, bodyMaterial);
  hood.position.set(0, 0.08, 0);
  group.add(hood);

  // Camera hangs on a short gimbal arm below the nose, like a real FPV/racing
  // camera drone's 3-axis gimbal mount rather than a flat panel.
  const gimbalArm = new THREE.Mesh(gimbalArmGeometry, darkMaterial);
  gimbalArm.position.set(0, -0.15, 0.22);
  gimbalArm.rotation.x = 0.5;
  group.add(gimbalArm);
  const camera = new THREE.Mesh(cameraGeometry, darkMaterial);
  camera.position.set(0, -0.26, 0.32);
  camera.rotation.x = 0.35;
  group.add(camera);
  const lens = new THREE.Mesh(lensGeometry, lensMaterial);
  lens.position.set(0, -0.28, 0.42);
  group.add(lens);

  for (const [lx, lz] of [[0.16, 0.16], [0.16, -0.16], [-0.16, 0.16], [-0.16, -0.16]]) {
    const leg = new THREE.Mesh(legGeometry, darkMaterial);
    leg.position.set(lx, -0.15, lz);
    group.add(leg);
  }

  const propellers = [];
  ARMS.forEach(([x, z], i) => {
    const arm = new THREE.Mesh(armGeometry, darkMaterial);
    arm.position.set(x * 0.55, 0, z * 0.55);
    arm.rotation.y = Math.atan2(x, z);
    group.add(arm);

    const motor = new THREE.Mesh(motorGeometry, darkMaterial);
    motor.position.set(x, 0.05, z);
    group.add(motor);

    const pivot = new THREE.Group();
    pivot.position.set(x, 0.11, z);
    const bladeA = new THREE.Mesh(bladeGeometry, bladeMaterial);
    pivot.add(bladeA);
    const bladeB = new THREE.Mesh(bladeGeometry, bladeMaterial);
    bladeB.rotation.y = Math.PI / 2;
    pivot.add(bladeB);
    group.add(pivot);
    propellers.push(pivot);

    const led = new THREE.Mesh(ledGeometry, i % 2 === 0 ? greenMaterial : redMaterial);
    led.position.set(x * 1.1, 0, z * 1.1);
    group.add(led);
  });

  const underLed = new THREE.Mesh(ledGeometry, blueMaterial);
  underLed.position.set(0, -0.09, 0);
  group.add(underLed);

  return { group, propellers };
}
