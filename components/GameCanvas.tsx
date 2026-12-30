import React, { useEffect, useRef } from 'react';
import { Engine } from '../game/Engine';
import { setEngine } from '../game/engineRef';
import { loadAircraftModels } from '../game/models/AircraftModels';
import { useGameStore } from '../store';

/** Hosts the WebGL canvas plus the 2D HUD canvas and owns the Engine lifetime. */
export const GameCanvas = () => {
  const glRef = useRef<HTMLCanvasElement>(null);
  const hudRef = useRef<HTMLCanvasElement>(null);
  const settings = useGameStore((s) => s.settings);
  const engineRef = useRef<Engine | null>(null);

  useEffect(() => {
    const canvas = glRef.current;
    const hud = hudRef.current;
    if (!canvas || !hud) return;
    let disposed = false;
    // Let the loading screen paint before the (synchronous) terrain build.
    const id = window.setTimeout(async () => {
      try {
        await loadAircraftModels();
      } catch (err) {
        if (!disposed) {
          console.error(err);
          alert('Aircraft models could not be loaded. Reload the game to try again.');
        }
        return;
      }
      if (disposed) return;
      try {
        const engine = new Engine(canvas, hud, useGameStore.getState().settings);
        engineRef.current = engine;
        setEngine(engine);
        useGameStore.getState().setScreen('MENU');
      } catch (err) {
        console.error(err);
        alert('WebGL could not be initialised on this device.');
      }
    }, 60);
    return () => {
      disposed = true;
      window.clearTimeout(id);
      engineRef.current?.dispose();
      engineRef.current = null;
      setEngine(null);
    };
  }, []);

  useEffect(() => {
    engineRef.current?.applySettings(settings);
  }, [settings]);

  return (
    <div className="absolute inset-0">
      <canvas ref={glRef} className="absolute inset-0 block" />
      <canvas ref={hudRef} className="absolute inset-0 block pointer-events-none" />
    </div>
  );
};
