import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { createAircraftModel } from '../game/models/AircraftModels';
import type { AircraftId } from '../game/data/aircraft';
import { AIRCRAFT } from '../game/data/aircraft';

/** Small turntable render of the selected airframe for the hangar screen. */
export const AircraftPreview = ({ id }: { id: AircraftId }) => {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1;
    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const studio = new RoomEnvironment();
    const env = pmrem.fromScene(studio, 0.04);
    studio.dispose();
    scene.environment = env.texture;
    scene.environmentIntensity = 0.55;
    const camera = new THREE.PerspectiveCamera(32, 1, 0.5, 500);
    scene.add(new THREE.HemisphereLight('#cfe3ff', '#3a3326', 0.95));
    const sun = new THREE.DirectionalLight('#fff2dd', 1.5);
    sun.position.set(16, 24, -16);
    scene.add(sun);
    const rim = new THREE.DirectionalLight('#8fb8ff', 0.9);
    rim.position.set(-20, 10, 25);
    scene.add(rim);

    const model = createAircraftModel(id, 'BLUE');
    const box = new THREE.Box3().setFromObject(model.root);
    const size = box.getSize(new THREE.Vector3()).length();
    const center = box.getCenter(new THREE.Vector3());
    model.root.position.sub(center);
    const pivot = new THREE.Group();
    pivot.add(model.root);
    scene.add(pivot);

    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(size * 0.6, 48),
      new THREE.MeshBasicMaterial({ color: '#8dffb6', transparent: true, opacity: 0.08 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -size * 0.18;
    scene.add(ground);

    let raf = 0;
    let t = 0;
    let last = performance.now();
    const resize = () => {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      renderer.setSize(w, h, false);
      camera.aspect = w / Math.max(h, 1);
      const distance = size * Math.max(1, 1.15 / Math.max(camera.aspect, 0.1));
      camera.position.set(distance * 0.69, distance * 0.55, -distance * 0.79);
      camera.lookAt(0, -size * 0.06, 0);
      camera.updateProjectionMatrix();
    };
    resize();
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const now = performance.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      t += dt;
      pivot.rotation.y = t * 0.45;
      pivot.rotation.z = Math.sin(t * 0.7) * 0.06;
      for (const p of model.props) p.rotation.z += dt * 20;
      for (const r of model.rotors) r.rotation.y += dt * 12;
      for (const r of model.tailRotors) r.rotation.x += dt * 30;
      renderer.render(scene, camera);
    };
    loop();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      ground.geometry.dispose();
      ground.material.dispose();
      env.dispose();
      pmrem.dispose();
      renderer.dispose();
    };
  }, [id]);

  return <canvas ref={ref} className="absolute inset-0 w-full h-full block" aria-label={`${AIRCRAFT[id].name} preview`} />;
};
