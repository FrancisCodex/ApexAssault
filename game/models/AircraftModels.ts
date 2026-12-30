import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import aircraftUrl from '../../assets/aircraft/aircraft.glb?url';
import { AIRCRAFT, type AircraftId } from '../data/aircraft';
import type { Team } from '../data/types';
import { PartBuilder, fuselage, wing, fin, box, cyl, tube, sphere } from './PartBuilder';

export interface AircraftModel {
  root: THREE.Group;
  body: THREE.Object3D;
  nozzles: { pos: THREE.Vector3; radius: number }[];
  props: THREE.Object3D[];
  rotors: THREE.Object3D[];
  tailRotors: THREE.Object3D[];
  wingtips: THREE.Vector3[];
  muzzle: THREE.Vector3;
  length: number;
}

const CANOPY = '#16222e';
const TEAM_MARK: Record<Team, string> = { BLUE: '#2563eb', RED: '#b91c1c' };
const apacheMaterial = new THREE.MeshStandardMaterial({
  vertexColors: true, metalness: 0.45, roughness: 0.5, envMapIntensity: 1.0,
});

type FixedWingId = Exclude<AircraftId, 'AH64'>;
type FlightAttachments = Pick<AircraftModel, 'nozzles' | 'wingtips' | 'muzzle' | 'length'>;
type AirframeTemplate = FlightAttachments & {
  body: THREE.Object3D;
  prop: THREE.Object3D | undefined;
};

const templates = new Map<FixedWingId, AirframeTemplate>();
let aircraftLoad: Promise<void> | undefined;

export function loadAircraftModels(): Promise<void> {
  return aircraftLoad ??= new GLTFLoader().loadAsync(aircraftUrl).then(({ scene }) => {
    for (const id of Object.keys(AIRCRAFT) as AircraftId[]) {
      if (id === 'AH64') continue;

      const node = scene.getObjectByName(id);
      const body = node?.children.find((child) => child.userData.part === 'airframe');
      const prop = node?.children.find((child) => child.userData.part === 'propeller');
      if (!node || !body || (id === 'SPITFIRE' && !prop)) {
        throw new Error(`Missing aircraft geometry for ${id}`);
      }

      // The Blender export stores these measurements in game space.
      const { length, muzzle, wingtips, nozzles = [] } = node.userData;
      const attachments: FlightAttachments = {
        length,
        muzzle: new THREE.Vector3().fromArray(muzzle),
        wingtips: [new THREE.Vector3().fromArray(wingtips), new THREE.Vector3().fromArray(wingtips, 3)],
        nozzles: [],
      };
      for (let i = 0; i < nozzles.length; i += 4) {
        attachments.nozzles.push({ pos: new THREE.Vector3().fromArray(nozzles, i), radius: nozzles[i + 3] });
      }
      templates.set(id, { body, prop, ...attachments });
    }
  }).catch((error) => {
    templates.clear();
    aircraftLoad = undefined;
    throw error;
  });
}

const redInsignias = new WeakMap<THREE.MeshStandardMaterial, THREE.MeshStandardMaterial>();

function prepareAirframe(root: THREE.Object3D, team: Team) {
  root.traverse((part) => {
    if (!(part instanceof THREE.Mesh)) return;
    part.castShadow = true;
    const material = part.material;
    if (team === 'RED' && material instanceof THREE.MeshStandardMaterial && material.name === 'Team insignia') {
      let red = redInsignias.get(material);
      if (!red) {
        red = material.clone();
        red.color.set(TEAM_MARK.RED);
        redInsignias.set(material, red);
      }
      part.material = red;
    }
  });
}
function buildApache(team: Team) {
  const b = new PartBuilder();
  const main = '#4f553a', dark = '#373b28';
  b.add(fuselage(9, [[0, 0.35], [0.12, 0.75], [0.35, 0.95], [0.7, 0.8], [1, 0.4]], 10, 1.25, 0.8), main, [0, 0, -1.2]);
  b.add(tube(0.35, 0.22, 7.5, 8), main, [0, 0.35, 6.6]); // tail boom
  b.add(sphere(0.5, 10, 8), CANOPY, [0, 0.75, -3.6], [0, 0, 0], [0.75, 1.1, 2.2]);
  b.add(sphere(0.5, 10, 8), CANOPY, [0, 1.15, -1.9], [0, 0, 0], [0.8, 1.0, 1.8]);
  b.addPair(box(0.9, 0.9, 3.2), dark, [0.95, 0.6, -0.2]); // engine nacelles
  b.addPair(wing(1.2, 0.9, 1.9, 0.1, 0.18), main, [0.6, -0.1, -0.6]); // stub wings
  b.addPair(box(0.5, 0.5, 1.8), '#5b6045', [1.9, -0.55, -0.1]); // hellfire racks
  b.addPair(tube(0.3, 0.3, 1.8, 8), '#3f4330', [2.3, -0.55, 0]); // rocket pods
  b.add(fin(1.6, 1.0, 2.2, 0.6, 0.18), main, [0, 0.4, 9.4]);
  b.addPair(wing(1.0, 0.7, 1.4, 0.1, 0.12), main, [0.1, 0.25, 9.6]);
  b.add(box(0.15, 0.8, 0.15), '#222', [0, -0.95, -4.0]); // gun mount
  b.add(tube(0.08, 0.08, 1.5, 6), '#222', [0, -1.3, -4.6]);
  b.addPair(box(0.12, 0.12, 2.2), '#222', [0.9, -1.35, -0.8]); // gear
  b.addPair(cyl(0.45, 0.45, 0.06, 14), TEAM_MARK[team], [0.75, 0.35, 3.0], [0, 0, Math.PI / 2]);
  b.add(cyl(0.18, 0.25, 0.9, 8), dark, [0, 1.55, -0.5]); // mast
  const geo = b.build();

  const rotor = new THREE.Group();
  const rb = new PartBuilder();
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    rb.add(box(7.2, 0.06, 0.5), '#1e1e1e', [Math.cos(a) * 3.6, 0, Math.sin(a) * 3.6], [0, -a, 0]);
  }
  rb.add(cyl(0.35, 0.35, 0.4, 10), '#2a2a2a');
  rotor.add(new THREE.Mesh(rb.build(), apacheMaterial));
  const disc = new THREE.Mesh(
    new THREE.CircleGeometry(7.3, 32),
    new THREE.MeshBasicMaterial({ color: '#111', transparent: true, opacity: 0.1, depthWrite: false, side: THREE.DoubleSide }),
  );
  disc.rotation.x = -Math.PI / 2;
  rotor.add(disc);
  rotor.position.set(0, 2.05, -0.5);

  const tail = new THREE.Group();
  const tb = new PartBuilder();
  tb.add(box(0.06, 2.6, 0.25), '#1e1e1e');
  tb.add(box(0.06, 0.25, 2.6), '#1e1e1e');
  tail.add(new THREE.Mesh(tb.build(), apacheMaterial));
  tail.position.set(0.35, 1.6, 10.0);

  return {
    geo, rotor, tail,
    meta: {
      nozzles: [],
      wingtips: [new THREE.Vector3(2.5, -0.1, 0), new THREE.Vector3(-2.5, -0.1, 0)],
      muzzle: new THREE.Vector3(0, -1.3, -5.4),
      length: 14,
    },
  };
}

export function createAircraftModel(id: AircraftId, team: Team): AircraftModel {
  const root = new THREE.Group();
  if (id === 'AH64') {
    const { geo, rotor, tail, meta } = buildApache(team);
    const body = new THREE.Mesh(geo, apacheMaterial);
    body.castShadow = true;
    root.add(body, rotor, tail);
    return { root, body, props: [], rotors: [rotor], tailRotors: [tail], ...meta };
  }

  const template = templates.get(id);
  if (!template) throw new Error(`Aircraft model ${id} has not loaded`);
  const body = template.body.clone();
  const prop = template.prop?.clone();
  if (prop) body.add(prop);
  prepareAirframe(body, team);
  root.add(body);
  return {
    root,
    body,
    props: prop ? [prop] : [],
    rotors: [],
    tailRotors: [],
    length: template.length,
    nozzles: template.nozzles.map(({ pos, radius }) => ({ pos: pos.clone(), radius })),
    wingtips: template.wingtips.map((point) => point.clone()),
    muzzle: template.muzzle.clone(),
  };
}
