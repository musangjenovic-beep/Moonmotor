import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { CharacterInstance, moonbloc, type ObjectSpec } from '../engine';

export type CameraPreset = 'three_quarter' | 'front' | 'profile' | 'back' | 'face' | 'full';

export interface Viewport3DHandle {
  setCameraPreset: (preset: CameraPreset) => void;
  captureSnapshot: () => string | null;
  resetView: () => void;
}

interface Viewport3DProps {
  character: CharacterInstance | null;
  sceneObjects: ObjectSpec[];
  sceneMode: 'character' | 'object' | 'mixed';
  isDark: boolean;
  isPlaying: boolean;
  animSpeed: number;
  showSkeleton: boolean;
  wireframe: boolean;
  showGrid: boolean;
  onFrameTick?: (time: number, duration: number) => void;
}

const CAMERA_PRESETS: Record<CameraPreset, { pos: [number, number, number]; target: [number, number, number] }> = {
  three_quarter: { pos: [1.55, 1.38, 2.35], target: [0, 0.92, 0] },
  front: { pos: [0, 1.22, 2.7], target: [0, 0.92, 0] },
  profile: { pos: [2.7, 1.22, 0], target: [0, 0.92, 0] },
  back: { pos: [0, 1.22, -2.7], target: [0, 0.92, 0] },
  face: { pos: [0.16, 1.56, 0.72], target: [0, 1.46, 0] },
  full: { pos: [2.2, 1.65, 3.4], target: [0, 0.85, 0] },
};

// Reusable scratch vectors outside loop (zero GC)
const _targetPos = new THREE.Vector3();
const _targetLook = new THREE.Vector3();

function detectSoftwareGl(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export const Viewport3D = forwardRef<Viewport3DHandle, Viewport3DProps>(function Viewport3D(
  {
    character,
    sceneObjects,
    sceneMode,
    isDark,
    isPlaying,
    animSpeed,
    showSkeleton,
    wireframe,
    showGrid,
    onFrameTick,
  },
  ref
) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);

  // Refs synced from React props without tearing down WebGL context
  const stateRef = useRef({
    character,
    isPlaying,
    animSpeed,
    showSkeleton,
    wireframe,
    onFrameTick,
  });
  stateRef.current = { character, isPlaying, animSpeed, showSkeleton, wireframe, onFrameTick };

  const sceneRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    controls: OrbitControls;
    charGroup: THREE.Group;
    objGroup: THREE.Group;
    grid: THREE.GridHelper;
    shadowMat: THREE.MeshBasicMaterial;
    skelHelper: THREE.SkeletonHelper | null;
    isSoftwareGl: boolean;
    transitioning: boolean;
    desiredPos: THREE.Vector3;
    desiredTarget: THREE.Vector3;
  } | null>(null);

  const rebuildCameraPreset = (preset: CameraPreset) => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    const cfg = CAMERA_PRESETS[preset];
    // Adjust face target height to match actual character height dynamically
    const h = stateRef.current.character?.getBuilt().landmarks.totalHeight ?? 1.65;
    if (preset === 'face') {
      ctx.desiredTarget.set(0, h * 0.88, 0);
      ctx.desiredPos.set(0.14, h * 0.91, Math.max(0.58, h * 0.42));
    } else if (sceneMode === 'object') {
      ctx.desiredTarget.set(0, 0.72, 0);
      ctx.desiredPos.set(cfg.pos[0] * 1.15, cfg.pos[1] * 0.95, cfg.pos[2] * 1.15);
    } else {
      ctx.desiredTarget.set(cfg.target[0], h * 0.52, cfg.target[2]);
      ctx.desiredPos.set(cfg.pos[0], h * (cfg.pos[1] / 1.62), cfg.pos[2]);
    }
    ctx.transitioning = true;
  };

  useImperativeHandle(ref, () => ({
    setCameraPreset: (preset: CameraPreset) => rebuildCameraPreset(preset),
    resetView: () => rebuildCameraPreset('three_quarter'),
    captureSnapshot: () => {
      const ctx = sceneRef.current;
      if (!ctx) return null;
      ctx.renderer.render(ctx.scene, ctx.camera);
      try {
        return ctx.renderer.domElement.toDataURL('image/jpeg', 0.78);
      } catch {
        return null;
      }
    },
  }));

  // Initialize WebGL Scene once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(container.clientWidth || 800, container.clientHeight || 600);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    moonbloc.configureRenderer(renderer.capabilities.getMaxAnisotropy(), isSoftwareGl);

    const onLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onRestored = () => setContextLost(false);
    renderer.domElement.addEventListener('webglcontextlost', onLost);
    renderer.domElement.addEventListener('webglcontextrestored', onRestored);

    const scene = new THREE.Scene();
    const bgHex = 0x0f1115;
    scene.background = new THREE.Color(bgHex);
    scene.fog = new THREE.Fog(bgHex, 6, 18);

    // Zero-dependency studio PBR environment reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    // Balanced 3-point warm/cool lighting rig
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x262930, 0.95);
    scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff1dc, 2.2);
    key.position.set(2.8, 4.4, 3.2);
    key.castShadow = !isSoftwareGl;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 14;
    const sd = 2.6;
    key.shadow.camera.left = -sd;
    key.shadow.camera.right = sd;
    key.shadow.camera.top = sd * 1.4;
    key.shadow.camera.bottom = -sd * 0.4;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    scene.add(key);

    const rim = new THREE.DirectionalLight(0x93c5fd, 1.05);
    rim.position.set(-2.6, 2.6, -2.8);
    scene.add(rim);

    // Ground plane + soft radial contact shadow
    const groundMat = new THREE.MeshStandardMaterial({
      color: 0x161920,
      roughness: 0.92,
      metalness: 0.05,
    });
    groundMat.name = 'StudioGround';
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(36, 36), groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.002;
    ground.receiveShadow = true;
    scene.add(ground);

    // Radial soft contact shadow canvas
    const shCanvas = document.createElement('canvas');
    shCanvas.width = 128;
    shCanvas.height = 128;
    const shCtx = shCanvas.getContext('2d')!;
    const grad = shCtx.createRadialGradient(64, 64, 6, 64, 64, 62);
    grad.addColorStop(0, 'rgba(0,0,0,0.52)');
    grad.addColorStop(0.55, 'rgba(0,0,0,0.2)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    shCtx.fillStyle = grad;
    shCtx.fillRect(0, 0, 128, 128);
    const shTex = new THREE.CanvasTexture(shCanvas);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.85,
    });
    const contactPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5), shadowMat);
    contactPlane.rotation.x = -Math.PI / 2;
    contactPlane.position.y = 0.001;
    scene.add(contactPlane);

    const grid = new THREE.GridHelper(14, 28, 0x3b4252, 0x222630);
    grid.position.y = 0.002;
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.45;
    scene.add(grid);

    const charGroup = new THREE.Group();
    const objGroup = new THREE.Group();
    scene.add(charGroup);
    scene.add(objGroup);

    const camera = new THREE.PerspectiveCamera(
      36,
      (container.clientWidth || 800) / Math.max(1, container.clientHeight || 600),
      0.08,
      60
    );
    camera.position.set(1.55, 1.38, 2.35);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0.9, 0);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.minDistance = 0.4;
    controls.maxDistance = 12;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.update();

    const ctx = {
      scene,
      camera,
      renderer,
      controls,
      charGroup,
      objGroup,
      grid,
      shadowMat,
      skelHelper: null as THREE.SkeletonHelper | null,
      isSoftwareGl,
      transitioning: false,
      desiredPos: camera.position.clone(),
      desiredTarget: controls.target.clone(),
    };
    sceneRef.current = ctx;

    const cancelTransition = () => {
      ctx.transitioning = false;
    };
    controls.addEventListener('start', cancelTransition);

    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth || 800;
      const h = Math.max(1, container.clientHeight || 600);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(container);

    let frameId = 0;
    let disposed = false;
    let lastTime = performance.now();
    let uiEmitAccum = 0;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!sync) {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      gl.flush();
      const poll = () => {
        if (disposed) {
          gl.deleteSync(sync);
          return;
        }
        const st = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (st === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 6);
        } else {
          gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 6);
    }

    function tick() {
      if (disposed) return;
      const now = performance.now();
      const delta = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const s = stateRef.current;
      if (s.character) {
        s.character.update(delta, s.isPlaying, s.animSpeed);
        uiEmitAccum += delta;
        if (uiEmitAccum >= 0.08 && s.onFrameTick) {
          uiEmitAccum = 0;
          s.onFrameTick(s.character.getAnimationTime(), s.character.getAnimationDuration());
        }
      }

      if (ctx.transitioning) {
        camera.position.x = THREE.MathUtils.damp(camera.position.x, ctx.desiredPos.x, 7.5, delta);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, ctx.desiredPos.y, 7.5, delta);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, ctx.desiredPos.z, 7.5, delta);
        controls.target.x = THREE.MathUtils.damp(controls.target.x, ctx.desiredTarget.x, 7.5, delta);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, ctx.desiredTarget.y, 7.5, delta);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, ctx.desiredTarget.z, 7.5, delta);
        _targetPos.copy(ctx.desiredPos);
        _targetLook.copy(ctx.desiredTarget);
        if (camera.position.distanceTo(_targetPos) < 0.01 && controls.target.distanceTo(_targetLook) < 0.01) {
          ctx.transitioning = false;
        }
      }

      controls.update();
      renderer.render(scene, camera);

      if (isSoftwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
    }

    if (isSoftwareGl) afterDraw(tick);
    else frameId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      ro.disconnect();
      controls.removeEventListener('start', cancelTransition);
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', onLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onRestored);
      shTex.dispose();
      shadowMat.dispose();
      groundMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
      sceneRef.current = null;
    };
  }, []);

  // Sync Theme Colors
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    const bg = isDark ? 0x0f1115 : 0xeef0f4;
    ctx.scene.background = new THREE.Color(bg);
    ctx.scene.fog = new THREE.Fog(bg, 6, 18);
    ctx.scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh && (obj as THREE.Mesh).material && ((obj as THREE.Mesh).material as THREE.Material).name === 'StudioGround') {
        ((obj as THREE.Mesh).material as THREE.MeshStandardMaterial).color.setHex(isDark ? 0x161920 : 0xe4e7ec);
      }
    });
    const gridMat = ctx.grid.material as THREE.LineBasicMaterial;
    gridMat.color.setHex(isDark ? 0x3b4252 : 0x94a3b8);
    gridMat.opacity = isDark ? 0.35 : 0.42;
    ctx.shadowMat.opacity = isDark ? 0.85 : 0.48;
  }, [isDark]);

  // Sync Grid visibility
  useEffect(() => {
    if (sceneRef.current) sceneRef.current.grid.visible = showGrid;
  }, [showGrid]);

  // Sync Active Character & Scene Mode
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    ctx.charGroup.clear();
    if (ctx.skelHelper) {
      ctx.scene.remove(ctx.skelHelper);
      ctx.skelHelper.dispose();
      ctx.skelHelper = null;
    }

    if (character && (sceneMode === 'character' || sceneMode === 'mixed')) {
      const charObj = character.getObject3D();
      charObj.position.set(sceneMode === 'mixed' ? -0.45 : 0, 0, 0);
      ctx.charGroup.add(charObj);
      if (showSkeleton) {
        const helper = new THREE.SkeletonHelper(character.getBuilt().root);
        const hMat = helper.material as THREE.LineBasicMaterial;
        hMat.depthTest = false;
        hMat.transparent = true;
        hMat.opacity = 0.9;
        ctx.skelHelper = helper;
        ctx.scene.add(helper);
      }
    }
  }, [character, sceneMode, showSkeleton]);

  // Sync wireframe toggle across character & object meshes
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    const applyWire = (root: THREE.Object3D) => {
      root.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh && mesh.material) {
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          mats.forEach((m) => {
            if ('wireframe' in m) {
              (m as THREE.MeshStandardMaterial).wireframe = wireframe;
            }
          });
        }
      });
    };
    applyWire(ctx.charGroup);
    applyWire(ctx.objGroup);
  }, [wireframe, character, sceneObjects, sceneMode]);

  // Sync Procedural Objects
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    ctx.objGroup.clear();
    if (sceneMode === 'character' || sceneObjects.length === 0) return;

    const toShow = sceneMode === 'object' ? [sceneObjects[0]] : sceneObjects.slice(0, 3);
    toShow.forEach((spec, idx) => {
      const meshGroup = moonbloc.createObject(spec);
      if (sceneMode === 'mixed') {
        meshGroup.position.set(0.9 + idx * 1.15, 0, -0.35 - idx * 0.3);
      } else {
        meshGroup.position.set(0, 0, 0);
      }
      ctx.objGroup.add(meshGroup);
    });
  }, [sceneObjects, sceneMode]);

  return (
    <div className="relative h-full w-full overflow-hidden">
      <div ref={mountRef} className="h-full w-full" />
      {contextLost && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-900/90 text-sm text-slate-200">
          Contexte WebGL temporairement interrompu. Restauration en cours...
        </div>
      )}
    </div>
  );
});
