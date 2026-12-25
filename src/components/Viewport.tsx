"use client";

import { useEffect, useRef, useState } from "react";
import { BimEngine, type EngineCallbacks, type EngineState } from "@/lib/bim/engine";

/** Thin React wrapper that owns the lifecycle of the Three.js engine. */
export default function Viewport({
  state,
  callbacks,
  onEngine,
}: {
  state: EngineState;
  callbacks: EngineCallbacks;
  onEngine: (engine: BimEngine | null) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<BimEngine | null>(null);
  const stateRef = useRef(state);
  const cbRef = useRef(callbacks);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    stateRef.current = state;
    cbRef.current = callbacks;
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let engine: BimEngine;
    try {
      engine = new BimEngine(el, {
        onSelect: (id, additive) => cbRef.current.onSelect(id, additive),
        onAddWall: (a, b) => cbRef.current.onAddWall(a, b),
        onAddColumn: (p) => cbRef.current.onAddColumn(p),
        onAddMember: (a, b) => cbRef.current.onAddMember(a, b),
        onAddComponent: (p) => cbRef.current.onAddComponent(p),
        onAddSlab: (pts) => cbRef.current.onAddSlab(pts),
        onAddOpening: (h, o) => cbRef.current.onAddOpening(h, o),
        onAddRun: (pts) => cbRef.current.onAddRun(pts),
        onAddDevice: (p, h) => cbRef.current.onAddDevice(p, h),
        onMoveWallPoint: (id, which, pt) => cbRef.current.onMoveWallPoint?.(id, which, pt),
        onMoveElement: (id, pt) => cbRef.current.onMoveElement?.(id, pt),
        onMoveOpening: (id, offset) => cbRef.current.onMoveOpening?.(id, offset),
        onContextMenu: (id, x, y) => cbRef.current.onContextMenu?.(id, x, y),
        onAddSection: (cut) => cbRef.current.onAddSection?.(cut),
        onCursorReadout: (r) => cbRef.current.onCursorReadout?.(r),
        onStatus: (t) => cbRef.current.onStatus(t),
      });
    } catch (e) {
      // Report outside the effect body: the effect only wires up the external engine.
      const message = e instanceof Error ? e.message : "WebGL is not available";
      queueMicrotask(() => setError(message));
      return;
    }
    engineRef.current = engine;
    engine.update(stateRef.current);
    onEngine(engine);
    return () => {
      onEngine(null);
      engine.dispose();
      engineRef.current = null;
    };
  }, [onEngine]);

  useEffect(() => {
    engineRef.current?.update(state);
  }, [state]);

  return (
    <div ref={containerRef} className="absolute inset-0 overflow-hidden">
      {error && (
        <div className="absolute inset-0 grid place-items-center p-8 text-center text-sm text-slate-500">
          <div>
            <p className="font-medium text-slate-700">The 3D viewport could not start</p>
            <p className="mt-1">WebGL is required. {error}</p>
          </div>
        </div>
      )}
    </div>
  );
}
