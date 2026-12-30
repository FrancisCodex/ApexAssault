import * as THREE from 'three';
import type { AircraftId } from '../data/aircraft';
import type { PlayerController } from '../PlayerController';
import { clamp, DEG, headingOf } from '../core/utils';
import { PartBuilder, box, cyl, fuselage, sphere } from './PartBuilder';

type Readout = 'FLIGHT' | 'POWER' | 'SYSTEMS';
type Gauge = 'IAS' | 'ALT' | 'V/S' | 'HDG' | 'THR' | 'G';
type Display = [readout: Readout, x: number, y: number, width: number, height: number];
type Dial = [gauge: Gauge, x: number, y: number, radius: number];
type Point = [number, number, number];

interface Layout {
  finish: string;
  trim: string;
  nose: string;
  displayColor: string;
  bow: 'light' | 'arched' | 'framed' | 'split';
  stickX: number;
  noseLength: number;
  displays: Display[];
  gauges: Dial[];
}

const TOMCAT: Layout = {
  finish: '#353d46', trim: '#5d6570', nose: '#7c8b95', displayColor: '#86f8ad',
  bow: 'arched', stickX: 0, noseLength: 3.6,
  displays: [['FLIGHT', -.33, -.50, .35, .25], ['SYSTEMS', .33, -.50, .35, .25]],
  gauges: [['IAS', 0, -.43, .065], ['ALT', 0, -.58, .065]],
};

const LAYOUTS: Partial<Record<AircraftId, Layout>> = {
  F14: TOMCAT,
  F22: {
    finish: '#272b32', trim: '#485566', nose: '#6c8195', displayColor: '#9eeeff',
    bow: 'light', stickX: .48, noseLength: 3.8,
    displays: [['FLIGHT', -.23, -.49, .42, .26], ['SYSTEMS', .23, -.49, .42, .26],
               ['POWER', 0, -.70, .43, .12]],
    gauges: [],
  },
  A10: {
    finish: '#434a42', trim: '#646c5a', nose: '#86958f', displayColor: '#a6ff9f',
    bow: 'arched', stickX: 0, noseLength: 3.0,
    displays: [['FLIGHT', -.39, -.52, .34, .27], ['SYSTEMS', .39, -.52, .34, .27]],
    gauges: [['IAS', -.085, -.46, .065], ['ALT', .085, -.46, .065], ['G', 0, -.61, .070]],
  },
  SPITFIRE: {
    finish: '#37483a', trim: '#77836b', nose: '#687747', displayColor: '#ffe2aa',
    bow: 'framed', stickX: 0, noseLength: 2.85,
    displays: [],
    gauges: [['IAS', -.27, -.45, .112], ['HDG', 0, -.45, .112], ['ALT', .27, -.45, .112],
             ['THR', -.27, -.70, .105], ['G', 0, -.70, .105], ['V/S', .27, -.70, .105]],
  },
  AH64: {
    finish: '#343b36', trim: '#596654', nose: '#4d5846', displayColor: '#a7ffd4',
    bow: 'split', stickX: 0, noseLength: 1.35,
    displays: [['FLIGHT', -.29, -.53, .40, .30], ['SYSTEMS', .29, -.53, .40, .30],
               ['POWER', 0, -.77, .45, .12]],
    gauges: [],
  },
};

const PANEL_Z = -1.18;
const INK = '#e9eee4';
const BLACK = '#12171b';
const _forward = new THREE.Vector3();

interface FlightData {
  speed: number;
  altitude: number;
  climb: number;
  heading: number;
  pitch: number;
  bank: number;
  power: number;
  g: number;
  health: number;
  ammo: number;
  stores: string;
  flares: number;
  powerName: string;
}

function panelShape(points: [number, number][], depth: number) {
  const shape = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
  return new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: true, bevelSegments: 2, bevelSize: .014, bevelThickness: .014,
  });
}

function brace(parts: PartBuilder, from: Point, to: Point, width: number, color: string) {
  const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to);
  const axis = b.clone().sub(a);
  const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion()
    .setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.clone().normalize()));
  parts.add(box(width, axis.length(), width * .9), color,
    a.lerp(b, .5).toArray(), [e.x, e.y, e.z]);
}

function buildInterior(layout: Layout) {
  const parts = new PartBuilder();
  const { finish, trim, nose, bow, noseLength } = layout;
  const framed = bow === 'framed' || bow === 'split';

  // Closed tub, instrument binnacle and forward deck. The open area is the windshield.
  parts.add(box(1.69, .10, 2.65), finish, [0, -.99, -.32]);
  parts.add(box(1.69, .71, .12), finish, [0, -.64, .96]);
  parts.addPair(box(.09, .74, 2.51), finish, [.83, -.61, -.29]);
  parts.addPair(box(.29, .09, 1.9), trim, [.67, -.49, -.13]);
  parts.addPair(box(.075, .06, 2.45), trim, [.83, -.235, -.26]);
  parts.add(panelShape([
    [-.81, -.94], [.81, -.94], [.81, -.48], [.63, -.33], [.43, -.302],
    [-.43, -.302], [-.63, -.33], [-.81, -.48],
  ], .28), finish, [0, 0, PANEL_Z - .31]);
  parts.add(panelShape([
    [-.80, -.43], [-.63, -.301], [-.48, -.265], [.48, -.265], [.63, -.301], [.80, -.43],
    [.75, -.461], [.58, -.336], [-.58, -.336], [-.75, -.461],
  ], .33), trim, [0, 0, PANEL_Z - .35]);
  parts.add(fuselage(noseLength, [
    [0, .025], [.18, .23], [.42, .43], [.72, .57], [1, .66],
  ], 24, .64, 1.12), nose, [0, -.65, -1.25 - noseLength / 2]);

  // Seat cushion, harness guides and the view over the shoulder.
  parts.add(box(.52, .11, .64), BLACK, [0, -.75, .58]);
  parts.add(box(.49, .75, .14), BLACK, [0, -.36, .68], [.10, 0, 0]);
  parts.add(box(.30, .22, .15), trim, [0, .07, .72]);
  parts.addPair(box(.055, .52, .018), '#8b7761', [.151, -.295, .591], [.10, 0, 0]);

  for (const side of [-1, 1]) {
    parts.add(box(.23, .023, .63), '#4b514f', [side * .244, -.926, -.59]);
    for (let i = 0; i < 5; i++) {
      parts.add(cyl(.021, .024, .022, 8), i % 3 === 0 ? '#9ea89d' : BLACK,
        [side * (.66 + .075 * (i % 2)), -.432, -.92 + i * .127]);
    }
    const base: Point = [side * .82, -.22, -1.22];
    const top: Point = [side * (bow === 'split' ? .48 : .39), bow === 'split' ? .49 : .43, -.98];
    if (framed) {
      brace(parts, base, top, .042, trim);
      brace(parts, top, [side * .46, .57, .74], .039, trim);
      brace(parts, [side * .46, .57, .74], [side * .82, -.23, .84], .045, trim);
    }
  }
  if (framed) {
    const w = bow === 'split' ? .48 : .39;
    const y = bow === 'split' ? .49 : .43;
    brace(parts, [-w, y, -.98], [w, y, -.98], .044, trim);
    if (bow === 'split') brace(parts, [.38, -.28, -1.22], [.16, .49, -.98], .029, trim);
  } else {
    if (bow === 'arched') {
      parts.add(new THREE.TorusGeometry(.76, .024, 8, 36, Math.PI), trim,
        [0, -.24, -1.25], [0, 0, 0], [1.08, .93, 1]);
    }
    parts.add(new THREE.TorusGeometry(.77, .027, 8, 36, Math.PI), trim,
      [0, -.23, .85], [0, 0, 0], [1.08, .98, 1]);
  }
  return parts;
}

function addText(ctx: CanvasRenderingContext2D, value: string, x: number, y: number, size: number,
                 color = INK, align: CanvasTextAlign = 'left') {
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.font = `600 ${size}px monospace`;
  ctx.fillText(value, x, y);
}

function drawDisplay(ctx: CanvasRenderingContext2D, kind: Readout, ink: string, data: FlightData) {
  const w = ctx.canvas.width, h = ctx.canvas.height;
  ctx.fillStyle = '#08161a';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.4;
  ctx.globalAlpha = .26;
  ctx.strokeRect(8, 8, w - 16, h - 16);
  ctx.globalAlpha = 1;
  if (kind === 'POWER') {
    addText(ctx, data.powerName, 19, 42, 27, ink);
    addText(ctx, `${data.power}%`, w - 18, 42, 31, INK, 'right');
    ctx.strokeRect(20, 61, w - 40, 21);
    ctx.fillStyle = ink;
    ctx.fillRect(22, 63, (w - 44) * data.power / 100, 17);
    return;
  }

  addText(ctx, kind === 'FLIGHT' ? 'PRIMARY FLIGHT' : 'AIRFRAME / STORES', 17, 32, 22, ink);
  if (kind === 'SYSTEMS') {
    const rows = [
      [data.powerName, `${data.power}%`], ['AIRFRAME', `${data.health}%`],
      [data.stores, String(data.ammo)], ['FLARES', String(data.flares)],
    ];
    rows.forEach(([label, value], i) => {
      const y = 77 + i * 37;
      addText(ctx, label, 21, y, 24);
      addText(ctx, value, w - 21, y, 28, ink, 'right');
    });
    return;
  }

  // Artificial horizon and fixed aircraft reference.
  const x = w / 2, y = 109;
  ctx.save();
  ctx.beginPath();
  ctx.rect(93, 47, w - 186, 129);
  ctx.clip();
  ctx.translate(x, y);
  ctx.rotate(-data.bank);
  const horizon = clamp(data.pitch * 2.5, -165, 165);
  ctx.fillStyle = '#1c465a';
  ctx.fillRect(-350, -350, 700, horizon + 350);
  ctx.fillStyle = '#544030';
  ctx.fillRect(-350, horizon, 700, 400);
  ctx.strokeStyle = INK;
  ctx.beginPath();
  ctx.moveTo(-200, horizon);
  ctx.lineTo(200, horizon);
  for (let step = -4; step <= 4; step++) {
    if (!step) continue;
    const dy = horizon + step * 24;
    const half = step % 2 ? 14 : 26;
    ctx.moveTo(-half, dy);
    ctx.lineTo(half, dy);
  }
  ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x - 30, y);
  ctx.lineTo(x - 10, y);
  ctx.lineTo(x, y + 8);
  ctx.lineTo(x + 10, y);
  ctx.lineTo(x + 30, y);
  ctx.stroke();

  addText(ctx, 'KM/H', 15, 84, 16, ink);
  addText(ctx, String(data.speed), 14, 119, 30);
  addText(ctx, 'ALT M', w - 14, 84, 16, ink, 'right');
  addText(ctx, String(data.altitude), w - 11, 119, 27, INK, 'right');
  addText(ctx, `${String(data.heading).padStart(3, '0')}°`, x, 207, 27, ink, 'center');
  addText(ctx, `${data.climb >= 0 ? '+' : ''}${data.climb} M/S`, 15, 218, 18);
}

function drawGauge(ctx: CanvasRenderingContext2D, gauge: Gauge, data: FlightData) {
  const gauges: Record<Gauge, [value: number, fraction: number, unit: string]> = {
    IAS: [data.speed, data.speed / 800, 'KM/H'],
    ALT: [data.altitude, data.altitude / 6000, 'M'],
    'V/S': [data.climb, (data.climb + 120) / 240, 'M/S'],
    HDG: [data.heading, data.heading / 360, 'DEG'],
    THR: [data.power, data.power / 100, '%'],
    G: [data.g, (data.g + 2) / 12, 'G'],
  };
  const [value, fraction, unit] = gauges[gauge];
  const c = 96;
  ctx.clearRect(0, 0, c * 2, c * 2);
  ctx.fillStyle = '#111719';
  ctx.beginPath();
  ctx.arc(c, c, c, 0, 2 * Math.PI);
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#abb1a1';
  const start = Math.PI * .75, sweep = Math.PI * 1.5;
  for (let i = 0; i <= 12; i++) {
    const angle = start + sweep * i / 12;
    const inner = i % 3 === 0 ? 68 : 76;
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(angle) * inner, c + Math.sin(angle) * inner);
    ctx.lineTo(c + Math.cos(angle) * 85, c + Math.sin(angle) * 85);
    ctx.stroke();
  }
  const angle = start + sweep * clamp(fraction, 0, 1);
  ctx.strokeStyle = '#f7c873';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(c, c);
  ctx.lineTo(c + Math.cos(angle) * 68, c + Math.sin(angle) * 68);
  ctx.stroke();
  ctx.fillStyle = '#b4beba';
  ctx.beginPath();
  ctx.arc(c, c, 6, 0, Math.PI * 2);
  ctx.fill();
  addText(ctx, gauge, c, 63, 22, INK, 'center');
  addText(ctx, String(value), c, 142, 34, INK, 'center');
  addText(ctx, unit, c, 167, 18, '#adb9a6', 'center');
}

export function createCockpit(id: AircraftId) {
  const root = new THREE.Group();
  const layout = LAYOUTS[id] ?? TOMCAT;
  const parts = buildInterior(layout);
  const displays: { texture: THREE.CanvasTexture; paint: (data: FlightData) => void }[] = [];
  const opaque = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .77, metalness: .07 });

  function addFace(x: number, y: number, geometry: THREE.BufferGeometry, width: number, height: number,
                   paint: (ctx: CanvasRenderingContext2D, data: FlightData) => void) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    const face = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }));
    face.position.set(x, y, PANEL_Z + .01);
    root.add(face);
    displays.push({ texture, paint: (data) => paint(ctx, data) });
  }

  for (const [kind, x, y, w, h] of layout.displays) {
    parts.add(box(w + .038, h + .035, .037), BLACK, [x, y, PANEL_Z - .012]);
    for (const side of [-1, 1]) {
      for (let i = -1; i <= 1; i++) {
        if (kind !== 'POWER') parts.add(box(.012, .022, .009), layout.trim,
          [x + side * (w / 2 + .011), y + i * h * .30, PANEL_Z + .008]);
      }
    }
    addFace(x, y, new THREE.PlaneGeometry(w, h), 384, kind === 'POWER' ? 108 : 234,
      (ctx, data) => drawDisplay(ctx, kind, layout.displayColor, data));
  }
  for (const [gauge, x, y, radius] of layout.gauges) {
    parts.add(cyl(radius + .012, radius + .012, .032, 28), '#78817a',
      [x, y, PANEL_Z - .009], [Math.PI / 2, 0, 0]);
    addFace(x, y, new THREE.CircleGeometry(radius, 36), 192, 192,
      (ctx, data) => drawGauge(ctx, gauge, data));
  }

  const stick = new THREE.Group();
  const stickParts = new PartBuilder();
  stickParts.add(cyl(.022, .045, .27, 12), BLACK, [0, .13, 0]);
  stickParts.add(sphere(.043, 12, 8), '#32393d', [0, .27, 0], [0, 0, 0], [1.05, 1.24, .84]);
  stickParts.add(box(.018, .014, .012), '#c5624e', [.008, .29, .030]);
  stick.add(new THREE.Mesh(stickParts.build(), opaque));
  stick.position.set(layout.stickX, -.90, layout.stickX ? -.70 : -.81);
  root.add(stick, new THREE.Mesh(parts.build(), opaque));

  const lever = new THREE.Group();
  const leverParts = new PartBuilder();
  leverParts.add(cyl(.016, .018, .105, 10), BLACK, [0, .052, 0]);
  leverParts.add(box(.11, .039, .044), BLACK, [0, .11, 0]);
  lever.add(new THREE.Mesh(leverParts.build(), opaque));
  lever.position.set(-.64, -.44, -.64);
  root.add(lever);

  const pedals = [-1, 1].map((side) => {
    const parts = new PartBuilder();
    parts.add(box(.15, .19, .045), '#454c50');
    for (let i = -1; i <= 1; i++) {
      parts.add(box(.13, .018, .014), '#839091', [0, i * .048, .024]);
    }
    const pedal = new THREE.Mesh(parts.build(), opaque);
    pedal.position.set(side * .244, -.815, -.83);
    pedal.rotation.x = -.36;
    root.add(pedal);
    return pedal;
  });

  let refreshIn = 0;
  return {
    root,
    update(dt: number, pc: PlayerController) {
      const ac = pc.ac;
      stick.rotation.set(-ac.controls.pitch * .24, 0, -ac.controls.roll * .24);
      lever.rotation.x = (.5 - clamp(ac.throttle, 0, 1)) * 1.25;
      pedals[0].position.z = -.83 + ac.controls.yaw * .08;
      pedals[1].position.z = -.83 - ac.controls.yaw * .08;
      refreshIn -= dt;
      if (refreshIn > 0) return;
      refreshIn = 1 / 15;
      ac.forward(_forward);
      const data = {
        speed: Math.round(ac.speed * 3.6),
        altitude: Math.round(ac.position.y),
        climb: Math.round(ac.velocity.y),
        heading: Math.round(headingOf(_forward)) % 360,
        pitch: Math.asin(clamp(_forward.y, -1, 1)) / DEG,
        bank: ac.bankAngle(),
        power: Math.round(clamp(ac.throttle, 0, 1) * 100),
        g: Number(ac.gForce.toFixed(1)),
        health: Math.round(clamp(ac.hp / ac.maxHp, 0, 1) * 100),
        ammo: pc.ammo,
        stores: pc.weaponSlot === 'SP' ? ac.spec.special : ac.spec.missile,
        flares: ac.flares,
        powerName: ac.isHeli ? 'COLLECTIVE' : 'THROTTLE',
      };
      for (const { texture, paint } of displays) {
        paint(data);
        texture.needsUpdate = true;
      }
    },
    dispose() {
      root.removeFromParent();
      opaque.dispose();
      root.traverse((part) => {
        if (!(part instanceof THREE.Mesh)) return;
        part.geometry.dispose();
        if (part.material !== opaque) (part.material as THREE.Material).dispose();
      });
      for (const { texture } of displays) texture.dispose();
    },
  };
}
