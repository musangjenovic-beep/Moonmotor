import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  CharacterInstance,
  moonbloc,
  resolveQualityConfig,
  type LightingEnvironment,
  type ObjectSpec,
  type QualityProfileName,
} from '../engine';

export type CameraPreset = 'three_quarter' | 'front' | 'profile' | 'back' | 'top' | 'face' | 'full';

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
  lightingEnv?: LightingEnvironment;
  qualityProfile?: QualityProfileName;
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
  top: { pos: [0, 2.35, 0.25], target: [0, 1.55, 0] },
  face: { pos: [0.16, 1.56, 0.72], target: [0, 1.46, 0] },
  full: { pos: [2.2, 1.65, 3.4], target: [0, 0.85, 0] },
};

interface LightingPresetConfig {
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  keyColor: number;
  keyIntensity: number;
  keyPos: [number, number, number];
  fillColor: number;
  fillIntensity: number;
  fillPos: [number, number, number];
  rimColor: number;
  rimIntensity: number;
  rimPos: [number, number, number];
  exposure: number;
  darkBg: number;
  lightBg: number;
  darkGround: number;
  lightGround: number;
  fogNear: number;
  fogFar: number;
}

const LIGHTING_PRESETS: Record<LightingEnvironment, LightingPresetConfig> = {
  studio: {
    hemiSky: 0xdbeafe,
    hemiGround: 0x262930,
    hemiIntensity: 0.92,
    keyColor: 0xfff1dc,
    keyIntensity: 2.25,
    keyPos: [2.8, 4.4, 3.2],
    fillColor: 0xdce9ff,
    fillIntensity: 0.65,
    fillPos: [-3.2, 1.9, 2.6],
    rimColor: 0x93c5fd,
    rimIntensity: 1.05,
    rimPos: [-2.6, 2.6, -2.8],
    exposure: 1.08,
    darkBg: 0x0f1115,
    lightBg: 0xeef0f4,
    darkGround: 0x161920,
    lightGround: 0xe4e7ec,
    fogNear: 6,
    fogFar: 18,
  },
  daylight: {
    hemiSky: 0xbfe0ff,
    hemiGround: 0x7c7464,
    hemiIntensity: 1.15,
    keyColor: 0xfff6e5,
    keyIntensity: 2.65,
    keyPos: [4.2, 5.8, 3.6],
    fillColor: 0xcfe8ff,
    fillIntensity: 0.72,
    fillPos: [-3.6, 2.4, 2.0],
    rimColor: 0xe0f2fe,
    rimIntensity: 0.7,
    rimPos: [-2.8, 3.2, -3.4],
    exposure: 1.04,
    darkBg: 0xcad8e8,
    lightBg: 0xdde9f5,
    darkGround: 0xbec5cc,
    lightGround: 0xd4d9df,
    fogNear: 9,
    fogFar: 26,
  },
  dramatic: {
    hemiSky: 0x6b7280,
    hemiGround: 0x141519,
    hemiIntensity: 0.42,
    keyColor: 0xffd5a6,
    keyIntensity: 3.1,
    keyPos: [3.2, 3.8, 1.9],
    fillColor: 0x6082b6,
    fillIntensity: 0.28,
    fillPos: [-3.4, 1.4, 2.2],
    rimColor: 0x60a5fa,
    rimIntensity: 1.65,
    rimPos: [-2.2, 2.8, -2.5],
    exposure: 1.12,
    darkBg: 0x090b10,
    lightBg: 0x1a1e26,
    darkGround: 0x101319,
    lightGround: 0x171b22,
    fogNear: 5,
    fogFar: 15,
  },
  portrait: {
    hemiSky: 0xfef3e7,
    hemiGround: 0x3b3532,
    hemiIntensity: 0.85,
    keyColor: 0xffead4,
    keyIntensity: 2.35,
    keyPos: [1.8, 2.9, 3.4],
    fillColor: 0xe6eefc,
    fillIntensity: 0.92,
    fillPos: [-2.4, 1.8, 3.0],
    rimColor: 0xfde2c4,
    rimIntensity: 1.1,
    rimPos: [-1.8, 2.4, -2.6],
    exposure: 1.1,
    darkBg: 0x141214,
    lightBg: 0xf2ece7,
    darkGround: 0x1b191b,
    lightGround: 0xe8e1db,
    fogNear: 6,
    fogFar: 17,
  },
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
    lightingEnv = 'studio',
    qualityProfile = 'auto',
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
  const lastFramedHeightRef = useRef<number | null>(null);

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
    groundMat: THREE.MeshStandardMaterial;
    hemi: THREE.HemisphereLight;
    key: THREE.DirectionalLight;
    fill: THREE.DirectionalLight;
    rim: THREE.DirectionalLight;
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
    // Adjust camera distance and target height proportionally from infant (0.65m) to tall adult (2.05m)
    const h = stateRef.current.character?.getBuilt().landmarks.totalHeight ?? 1.65;
    const hScale = THREE.MathUtils.clamp(h / 1.62, 0.42, 1.32);
    const isPortraitViewport = ctx.camera.aspect < 0.85;
    const aspectPad = isPortraitViewport ? 1.18 : 1.0;

    if (preset === 'face') {
      const lm = stateRef.current.character?.getBuilt().landmarks;
      const headH = lm ? Math.max(0.14, (lm.headTopY - lm.jawY) * 1.15) : h * 0.135;
      const eyeY = lm ? lm.eyeY : h * 0.89;
      ctx.desiredTarget.set(0, eyeY, 0);
      ctx.desiredPos.set(
        headH * 0.58,
        eyeY + headH * 0.06,
        Math.max(0.32, headH * 2.95 * aspectPad)
      );
    } else if (preset === 'top') {
      const lm = stateRef.current.character?.getBuilt().landmarks;
      const headH = lm ? Math.max(0.14, (lm.headTopY - lm.jawY) * 1.15) : h * 0.135;
      const crownY = lm ? lm.headTopY - headH * 0.22 : h * 0.94;
      ctx.desiredTarget.set(0, crownY, -headH * 0.05);
      ctx.desiredPos.set(0, crownY + Math.max(0.36, headH * 2.6 * aspectPad), headH * 0.42);
    } else if (sceneMode === 'object') {
      ctx.desiredTarget.set(0, 0.72, 0);
      ctx.desiredPos.set(
        cfg.pos[0] * 1.15 * aspectPad,
        cfg.pos[1] * 0.95,
        cfg.pos[2] * 1.15 * aspectPad
      );
    } else {
      ctx.desiredTarget.set(cfg.target[0], h * 0.51, cfg.target[2]);
      ctx.desiredPos.set(
        cfg.pos[0] * hScale * aspectPad,
        h * (cfg.pos[1] / 1.62),
        cfg.pos[2] * hScale * aspectPad
      );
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
    renderer.domElement.style.touchAction = 'none';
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

    // Balanced 4-point lighting rig (hemisphere + key + soft fill + rim)
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x262930, 0.92);
    scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff1dc, 2.25);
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

    const fill = new THREE.DirectionalLight(0xdce9ff, 0.65);
    fill.position.set(-3.2, 1.9, 2.6);
    scene.add(fill);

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
    controls.minDistance = 0.28;
    controls.maxDistance = 12;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };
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
      groundMat,
      hemi,
      key,
      fill,
      rim,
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

  // Sync Theme Colors & Lighting Environment
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    const preset = LIGHTING_PRESETS[lightingEnv] ?? LIGHTING_PRESETS.studio;
    const isLightEnv = lightingEnv === 'daylight';
    const isDarkEnv = lightingEnv === 'dramatic';
    const useLightSurface = isLightEnv || (!isDark && !isDarkEnv);

    const bg = useLightSurface ? preset.lightBg : preset.darkBg;
    const groundHex = useLightSurface ? preset.lightGround : preset.darkGround;

    ctx.scene.background = new THREE.Color(bg);
    ctx.scene.fog = new THREE.Fog(bg, preset.fogNear, preset.fogFar);
    ctx.groundMat.color.setHex(groundHex);
    ctx.renderer.toneMappingExposure = preset.exposure;

    ctx.hemi.color.setHex(preset.hemiSky);
    ctx.hemi.groundColor.setHex(preset.hemiGround);
    ctx.hemi.intensity = preset.hemiIntensity;

    ctx.key.color.setHex(preset.keyColor);
    ctx.key.intensity = preset.keyIntensity;
    ctx.key.position.set(...preset.keyPos);

    ctx.fill.color.setHex(preset.fillColor);
    ctx.fill.intensity = preset.fillIntensity;
    ctx.fill.position.set(...preset.fillPos);

    ctx.rim.color.setHex(preset.rimColor);
    ctx.rim.intensity = preset.rimIntensity;
    ctx.rim.position.set(...preset.rimPos);

    const gridMat = ctx.grid.material as THREE.LineBasicMaterial;
    gridMat.color.setHex(useLightSurface ? 0x94a3b8 : 0x3b4252);
    gridMat.opacity = useLightSurface ? 0.36 : 0.34;
    ctx.shadowMat.opacity = useLightSurface ? 0.44 : 0.85;
  }, [isDark, lightingEnv]);

  // Sync Quality Profile (shadow map resolution & pixel ratio)
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    const cfg = resolveQualityConfig(qualityProfile, ctx.isSoftwareGl);
    ctx.renderer.setPixelRatio(
      ctx.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, cfg.recommendedDpr)
    );
    const targetShadowSize = ctx.isSoftwareGl ? 1024 : Math.min(4096, cfg.shadowMapSize);
    const shadowsActive = !ctx.isSoftwareGl && cfg.shadowsEnabled;
    ctx.renderer.shadowMap.enabled = shadowsActive;
    ctx.key.castShadow = shadowsActive;
    if (ctx.key.shadow.mapSize.x !== targetShadowSize || ctx.key.shadow.mapSize.y !== targetShadowSize) {
      ctx.key.shadow.map?.dispose();
      ctx.key.shadow.map = null;
      ctx.key.shadow.mapSize.set(targetShadowSize, targetShadowSize);
    }
    ctx.renderer.shadowMap.needsUpdate = true;
  }, [qualityProfile]);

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
      // Dynamically reframe camera when switching between very different heights (e.g. baby vs adult)
      const h = character.getBuilt().landmarks.totalHeight;
      if (
        lastFramedHeightRef.current === null ||
        Math.abs(h - lastFramedHeightRef.current) > 0.22
      ) {
        lastFramedHeightRef.current = h;
        rebuildCameraPreset('three_quarter');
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
    <div className="relative h-full w-full touch-none overflow-hidden select-none">
      <div ref={mountRef} className="h-full w-full touch-none" />
      {contextLost && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-900/90 text-sm text-slate-200">
          Contexte WebGL temporairement interrompu. Restauration en cours...
        </div>
      )}
    </div>
  );
});
