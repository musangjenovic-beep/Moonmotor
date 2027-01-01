import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { VertexNormalsHelper } from 'three/examples/jsm/helpers/VertexNormalsHelper.js';
import {
  CharacterInstance,
  moonbloc,
  resolveQualityConfig,
  type HairGroupMetadata,
  type InspectionReport,
  type LightingEnvironment,
  type ObjectSpec,
  type QualityProfileName,
} from '../engine';

export type CameraPreset =
  | 'three_quarter'
  | 'front'
  | 'profile'
  | 'back'
  | 'top'
  | 'face'
  | 'full'
  | 'mouth'
  | 'teeth'
  | 'hair_front'
  | 'hair_profile_left'
  | 'hair_profile_right';

export type LabViewMode =
  | 'none'
  | 'anatomy'
  | 'face'
  | 'mouth'
  | 'teeth'
  | 'hair'
  | 'skeleton'
  | 'skinning'
  | 'topology';

export interface LabConfig {
  mode: LabViewMode;
  hairShowCap: boolean;
  hairShowFollicles: boolean;
  teethIsolateShell: boolean;
  skinningMode: 'validity' | 'bone';
  skinningBoneIndex: number;
  topologyShowNormals: boolean;
  topologyShowDefectPins: boolean;
  topologyWireframe: boolean;
}

export const DEFAULT_LAB_CONFIG: LabConfig = {
  mode: 'none',
  hairShowCap: true,
  hairShowFollicles: false,
  teethIsolateShell: false,
  skinningMode: 'validity',
  skinningBoneIndex: 0,
  topologyShowNormals: false,
  topologyShowDefectPins: true,
  topologyWireframe: false,
};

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
  labConfig?: LabConfig;
  inspectionReport?: InspectionReport | null;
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
  mouth: { pos: [0.06, 1.43, 0.34], target: [0, 1.42, 0.06] },
  teeth: { pos: [0.04, 1.42, 0.24], target: [0, 1.42, 0.06] },
  hair_front: { pos: [0.12, 1.58, 0.68], target: [0, 1.54, 0] },
  hair_profile_left: { pos: [0.68, 1.58, 0.08], target: [0, 1.54, 0] },
  hair_profile_right: { pos: [-0.68, 1.58, 0.08], target: [0, 1.54, 0] },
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
    hemiSky: 0xe0ecff,
    hemiGround: 0x2a2d36,
    hemiIntensity: 0.96,
    keyColor: 0xfff3e0,
    keyIntensity: 2.35,
    keyPos: [2.8, 4.4, 3.2],
    fillColor: 0xe2eeff,
    fillIntensity: 0.72,
    fillPos: [-3.2, 1.9, 2.6],
    rimColor: 0xa5d8ff,
    rimIntensity: 1.35,
    rimPos: [-2.6, 2.6, -2.8],
    exposure: 1.12,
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
    labConfig = DEFAULT_LAB_CONFIG,
    inspectionReport = null,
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
    labConfig,
    onFrameTick,
  });
  stateRef.current = { character, isPlaying, animSpeed, showSkeleton, wireframe, labConfig, onFrameTick };

  // Non-destructive backup of original visibility, materials & color attributes during Lab mode
  const labBackupRef = useRef<{
    origVisible: Map<THREE.Object3D, boolean>;
    origMaterial: Map<THREE.Mesh, THREE.Material | THREE.Material[]>;
    origColorAttr: Map<THREE.BufferGeometry, THREE.BufferAttribute | THREE.InterleavedBufferAttribute | null>;
    tempMaterials: THREE.Material[];
    tempGeometries: THREE.BufferGeometry[];
    normalsHelpers: VertexNormalsHelper[];
    follicleHolder: THREE.Group | null;
    follicleSourceObj: THREE.Object3D | null;
  }>({
    origVisible: new Map(),
    origMaterial: new Map(),
    origColorAttr: new Map(),
    tempMaterials: [],
    tempGeometries: [],
    normalsHelpers: [],
    follicleHolder: null,
    follicleSourceObj: null,
  });

  const sceneRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    controls: OrbitControls;
    charGroup: THREE.Group;
    objGroup: THREE.Group;
    labOverlayGroup: THREE.Group;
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
    const built = stateRef.current.character?.getBuilt();
    const lm = built?.landmarks;
    const h = lm?.totalHeight ?? 1.65;
    const hScale = THREE.MathUtils.clamp(h / 1.62, 0.42, 1.32);
    const isPortraitViewport = ctx.camera.aspect < 0.85;
    const aspectPad = isPortraitViewport ? 1.18 : 1.0;
    const headH = lm ? Math.max(0.14, (lm.headTopY - lm.jawY) * 1.15) : h * 0.135;
    const eyeY = lm ? lm.eyeY : h * 0.89;
    const mouthY = lm ? lm.jawY + headH * 0.25 : h * 0.84;

    if (preset === 'face') {
      ctx.desiredTarget.set(0, eyeY, 0);
      ctx.desiredPos.set(
        headH * 0.58,
        eyeY + headH * 0.06,
        Math.max(0.32, headH * 2.95 * aspectPad)
      );
    } else if (preset === 'mouth' || preset === 'teeth') {
      const distMul = preset === 'teeth' ? 1.18 : 1.55;
      const d = Math.max(0.16, headH * distMul * aspectPad);
      ctx.desiredTarget.set(0, mouthY, built ? built.headDepth * 0.32 : 0.05);
      ctx.desiredPos.set(d * 0.2, mouthY + headH * 0.02, (built ? built.headDepth * 0.32 : 0.05) + d);
    } else if (preset === 'hair_front') {
      const crownY = lm ? lm.headTopY - headH * 0.34 : h * 0.91;
      const d = Math.max(0.28, headH * 2.4 * aspectPad);
      ctx.desiredTarget.set(0, crownY, 0);
      ctx.desiredPos.set(headH * 0.25, crownY + headH * 0.05, d);
    } else if (preset === 'hair_profile_left' || preset === 'hair_profile_right') {
      const crownY = lm ? lm.headTopY - headH * 0.34 : h * 0.91;
      const d = Math.max(0.28, headH * 2.4 * aspectPad);
      const sign = preset === 'hair_profile_left' ? 1 : -1;
      ctx.desiredTarget.set(0, crownY, 0);
      ctx.desiredPos.set(sign * d, crownY + headH * 0.05, headH * 0.16);
    } else if (preset === 'top') {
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
    const labOverlayGroup = new THREE.Group();
    scene.add(charGroup);
    scene.add(objGroup);
    scene.add(labOverlayGroup);

    const camera = new THREE.PerspectiveCamera(
      36,
      (container.clientWidth || 800) / Math.max(1, container.clientHeight || 600),
      0.04,
      60
    );
    camera.position.set(1.55, 1.38, 2.35);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0.9, 0);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.minDistance = 0.09;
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
      labOverlayGroup,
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

      // Sync Lab helpers (normals + follicle root markers attached to animated Head/HairGroup)
      const lb = labBackupRef.current;
      if (lb.follicleHolder && lb.follicleSourceObj) {
        lb.follicleHolder.matrix.copy(lb.follicleSourceObj.matrixWorld);
      }
      for (let i = 0; i < lb.normalsHelpers.length; i++) {
        lb.normalsHelpers[i].update();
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
      if (showSkeleton || labConfig.mode === 'skeleton') {
        const helper = new THREE.SkeletonHelper(character.getBuilt().root);
        const hMat = helper.material as THREE.LineBasicMaterial;
        hMat.depthTest = false;
        hMat.transparent = true;
        hMat.opacity = 0.92;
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
  }, [character, sceneMode, showSkeleton, labConfig.mode]);

  // Apply non-destructive 3D Validation Laboratory modes (isolation, follicles, skinning heatmap, normals, defect pins)
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;

    const lb = labBackupRef.current;

    const cleanupLabOverrides = () => {
      lb.origMaterial.forEach((mat, mesh) => {
        mesh.material = mat;
      });
      lb.origMaterial.clear();

      lb.origColorAttr.forEach((attr, geo) => {
        if (attr) geo.setAttribute('color', attr);
        else geo.deleteAttribute('color');
      });
      lb.origColorAttr.clear();

      lb.origVisible.forEach((vis, obj) => {
        obj.visible = vis;
      });
      lb.origVisible.clear();

      lb.tempMaterials.forEach((m) => m.dispose());
      lb.tempMaterials = [];
      lb.tempGeometries.forEach((g) => g.dispose());
      lb.tempGeometries = [];
      lb.normalsHelpers.forEach((nh) => nh.dispose());
      lb.normalsHelpers = [];
      lb.follicleHolder = null;
      lb.follicleSourceObj = null;
      ctx.labOverlayGroup.clear();
    };

    cleanupLabOverrides();

    if (!character || (sceneMode !== 'character' && sceneMode !== 'mixed')) {
      return;
    }

    const built = character.getBuilt();
    const mode = labConfig.mode;
    const isWire = wireframe || (mode === 'topology' && labConfig.topologyWireframe);

    // Apply wireframe flag first on original materials (unless overridden below)
    const setWire = (root: THREE.Object3D, flag: boolean) => {
      root.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh && mesh.material) {
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          mats.forEach((m) => {
            if ('wireframe' in m) (m as THREE.MeshStandardMaterial).wireframe = flag;
          });
        }
      });
    };
    setWire(ctx.charGroup, isWire);
    setWire(ctx.objGroup, wireframe);

    if (mode === 'none') return cleanupLabOverrides;

    // Classify mesh/group roles cleanly
    const isChildOfNamed = (obj: THREE.Object3D, groupName: string): boolean => {
      let cur: THREE.Object3D | null = obj;
      while (cur && cur !== built.root) {
        if (cur.name === groupName || (groupName === 'Accessory' && cur.name.startsWith('Accessory'))) {
          return true;
        }
        cur = cur.parent;
      }
      return false;
    };

    const DENTAL_NAMES = new Set([
      'OralCavity',
      'Palate',
      'UpperGums',
      'UpperTeeth',
      'LowerTeeth',
      'LowerGums',
      'LowerTeethArch',
      'Tongue',
    ]);
    const BODY_LIMB_NAMES = new Set([
      'BodyMesh',
      'LeftHandMesh',
      'RightHandMesh',
      'LeftFootMesh',
      'RightFootMesh',
    ]);

    const saveVis = (obj: THREE.Object3D) => {
      if (!lb.origVisible.has(obj)) lb.origVisible.set(obj, obj.visible);
    };

    // 1. Visibility Isolation per mode
    built.root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      const isInst = Boolean((obj as THREE.InstancedMesh).isInstancedMesh);
      if (!mesh.isMesh && !isInst) return;

      const name = obj.name || '';
      const isClothing = isChildOfNamed(obj, 'ClothingGroup');
      const isHair = name.startsWith('Hair') || isChildOfNamed(obj, 'HairGroup');
      const isHairCap =
        name.includes('ScalpCap') || name.includes('CrownBase') || name.includes('CrownVolume');
      const isAccessory = isChildOfNamed(obj, 'Accessory');
      const isBody = BODY_LIMB_NAMES.has(name);
      const isDental = DENTAL_NAMES.has(name);

      saveVis(obj);

      if (mode === 'anatomy') {
        obj.visible = !isClothing && !isHair && !isAccessory;
      } else if (mode === 'face' || mode === 'mouth') {
        obj.visible = !isClothing && !isHair && !isAccessory && !isBody;
      } else if (mode === 'teeth') {
        if (labConfig.teethIsolateShell) {
          obj.visible = isDental;
        } else {
          obj.visible = !isClothing && !isHair && !isAccessory && !isBody;
        }
      } else if (mode === 'hair') {
        if (isClothing || isAccessory) obj.visible = false;
        else if (isHair && isHairCap && !labConfig.hairShowCap) obj.visible = false;
        else obj.visible = true;
      } else if (mode === 'skinning') {
        obj.visible = !isHair && !isAccessory;
      }
    });

    // 2. Mode-specific material & overlay visualizations
    if (mode === 'skeleton') {
      built.root.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh || !mesh.visible || !mesh.material) return;
        lb.origMaterial.set(mesh, mesh.material);
        const xrayMat = new THREE.MeshStandardMaterial({
          color: 0x64748b,
          roughness: 0.7,
          metalness: 0.1,
          transparent: true,
          opacity: 0.22,
          depthWrite: false,
        });
        lb.tempMaterials.push(xrayMat);
        mesh.material = xrayMat;
      });
    } else if (mode === 'skinning') {
      const boneCount = built.rig.skeleton.bones.length;
      const targetBoneIdx = THREE.MathUtils.clamp(labConfig.skinningBoneIndex, 0, Math.max(0, boneCount - 1));
      const rootRef = built.root;

      const hasBoneAncestor = (obj: THREE.Object3D): boolean => {
        let cur = obj.parent;
        while (cur && cur !== rootRef) {
          if ((cur as THREE.Bone).isBone) return true;
          cur = cur.parent;
        }
        return false;
      };

      built.root.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh || !mesh.visible || !mesh.geometry?.attributes.position) return;
        const geo = mesh.geometry;
        const pos = geo.attributes.position as THREE.BufferAttribute;
        const vCount = pos.count;
        const colors = new Float32Array(vCount * 3);

        const isSkinned = Boolean((obj as THREE.SkinnedMesh).isSkinnedMesh);
        const sw = geo.attributes.skinWeight as THREE.BufferAttribute | undefined;
        const si = geo.attributes.skinIndex as THREE.BufferAttribute | undefined;
        const rigidAttached = hasBoneAncestor(obj);

        for (let i = 0; i < vCount; i++) {
          let r = 0.2;
          let g = 0.24;
          let b = 0.32;

          if (labConfig.skinningMode === 'validity') {
            if (rigidAttached && !isSkinned) {
              // Rigid bone-parented part (eyes, teeth, lips, ears) -> cool slate blue
              r = 0.34;
              g = 0.56;
              b = 0.88;
            } else if (!isSkinned || !sw || !si) {
              // Unbound deformable mesh -> red alert
              r = 0.94;
              g = 0.18;
              b = 0.18;
            } else {
              const ws = [sw.getX(i), sw.getY(i), sw.getZ(i), sw.getW(i)];
              const bs = [si.getX(i), si.getY(i), si.getZ(i), si.getW(i)];
              const badBone = bs.some((bi) => !Number.isFinite(bi) || bi < 0 || bi >= boneCount);
              const badW = ws.some((w) => !Number.isFinite(w) || w < -1e-4);
              const sum = ws[0] + ws[1] + ws[2] + ws[3];
              if (badBone || !Number.isFinite(sum) || sum < 0.05) {
                r = 0.94;
                g = 0.18;
                b = 0.18;
              } else if (badW || Math.abs(sum - 1.0) > 0.02) {
                r = 0.96;
                g = 0.65;
                b = 0.12;
              } else {
                r = 0.14;
                g = 0.84;
                b = 0.44;
              }
            }
          } else {
            // Single-bone weight heatmap
            let bw = 0;
            if (isSkinned && sw && si) {
              if (Math.round(si.getX(i)) === targetBoneIdx) bw += sw.getX(i);
              if (Math.round(si.getY(i)) === targetBoneIdx) bw += sw.getY(i);
              if (Math.round(si.getZ(i)) === targetBoneIdx) bw += sw.getZ(i);
              if (Math.round(si.getW(i)) === targetBoneIdx) bw += sw.getW(i);
            }
            bw = THREE.MathUtils.clamp(bw, 0, 1);
            if (bw <= 0.002) {
              r = 0.18;
              g = 0.21;
              b = 0.28;
            } else if (bw < 0.35) {
              const t = bw / 0.35;
              r = 0.1;
              g = THREE.MathUtils.lerp(0.35, 0.85, t);
              b = 0.95;
            } else if (bw < 0.7) {
              const t = (bw - 0.35) / 0.35;
              r = THREE.MathUtils.lerp(0.1, 0.95, t);
              g = 0.9;
              b = THREE.MathUtils.lerp(0.95, 0.15, t);
            } else {
              const t = (bw - 0.7) / 0.3;
              r = 0.98;
              g = THREE.MathUtils.lerp(0.9, 0.18, t);
              b = 0.14;
            }
          }

          colors[i * 3] = r;
          colors[i * 3 + 1] = g;
          colors[i * 3 + 2] = b;
        }

        if (!lb.origColorAttr.has(geo)) {
          lb.origColorAttr.set(geo, geo.getAttribute('color') ?? null);
        }
        geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));

        lb.origMaterial.set(mesh, mesh.material);
        const heatMat = new THREE.MeshLambertMaterial({
          vertexColors: true,
          wireframe: isWire,
        });
        lb.tempMaterials.push(heatMat);
        mesh.material = heatMat;
      });
    } else if (mode === 'hair' && labConfig.hairShowFollicles) {
      const headBone = built.rig.bonesByName.get('Head');
      const hairGroup = headBone?.getObjectByName('HairGroup') ?? built.root.getObjectByName('HairGroup');
      const meta = hairGroup?.userData.hairMeta as HairGroupMetadata | undefined;
      const pts = meta?.folliclePositions ?? [];
      if (hairGroup && pts.length > 0) {
        const dotGeo = new THREE.SphereGeometry(Math.max(0.0018, built.headWidth * 0.015), 6, 5);
        const dotMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee, depthTest: false, transparent: true, opacity: 0.9 });
        const inst = new THREE.InstancedMesh(dotGeo, dotMat, pts.length);
        const m4 = new THREE.Matrix4();
        for (let i = 0; i < pts.length; i++) {
          m4.makeTranslation(pts[i][0], pts[i][1], pts[i][2]);
          inst.setMatrixAt(i, m4);
        }
        inst.instanceMatrix.needsUpdate = true;
        inst.renderOrder = 10;

        const holder = new THREE.Group();
        holder.matrixAutoUpdate = false;
        hairGroup.updateWorldMatrix(true, false);
        holder.matrix.copy(hairGroup.matrixWorld);
        holder.add(inst);
        ctx.labOverlayGroup.add(holder);

        lb.tempGeometries.push(dotGeo);
        lb.tempMaterials.push(dotMat);
        lb.follicleHolder = holder;
        lb.follicleSourceObj = hairGroup;
      }
    } else if (mode === 'topology') {
      if (labConfig.topologyShowDefectPins && inspectionReport) {
        const degPts: Array<[number, number, number]> = [];
        const normPts: Array<[number, number, number]> = [];
        for (const d of inspectionReport.meshDiagnostics) {
          for (const p of d.degeneratePositions) degPts.push(p);
          for (const p of d.badNormalPositions) normPts.push(p);
        }

        if (degPts.length > 0) {
          const g = new THREE.SphereGeometry(0.009, 8, 6);
          const m = new THREE.MeshBasicMaterial({ color: 0xff2244, depthTest: false });
          const im = new THREE.InstancedMesh(g, m, degPts.length);
          const mat4 = new THREE.Matrix4();
          degPts.forEach((p, idx) => {
            mat4.makeTranslation(p[0], p[1], p[2]);
            im.setMatrixAt(idx, mat4);
          });
          im.instanceMatrix.needsUpdate = true;
          im.renderOrder = 12;
          ctx.labOverlayGroup.add(im);
          lb.tempGeometries.push(g);
          lb.tempMaterials.push(m);
        }

        if (normPts.length > 0) {
          const g = new THREE.SphereGeometry(0.007, 8, 6);
          const m = new THREE.MeshBasicMaterial({ color: 0xf59e0b, depthTest: false });
          const im = new THREE.InstancedMesh(g, m, normPts.length);
          const mat4 = new THREE.Matrix4();
          normPts.forEach((p, idx) => {
            mat4.makeTranslation(p[0], p[1], p[2]);
            im.setMatrixAt(idx, mat4);
          });
          im.instanceMatrix.needsUpdate = true;
          im.renderOrder = 11;
          ctx.labOverlayGroup.add(im);
          lb.tempGeometries.push(g);
          lb.tempMaterials.push(m);
        }
      }

      if (labConfig.topologyShowNormals) {
        const targetMeshes = ['HeadMesh', 'UpperLip', 'LowerLip', 'Tongue', 'LeftHandMesh'];
        built.root.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (!mesh.isMesh || !mesh.visible) return;
          if (!targetMeshes.includes(mesh.name)) return;
          const nh = new VertexNormalsHelper(mesh, 0.011, 0x38bdf8);
          ctx.labOverlayGroup.add(nh);
          lb.normalsHelpers.push(nh);
        });
      }
    }

    return cleanupLabOverrides;
  }, [character, sceneMode, labConfig, inspectionReport, wireframe]);

  // Sync wireframe toggle across objects when Lab mode is none
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    if (labConfig.mode !== 'none') return;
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
  }, [wireframe, character, sceneObjects, sceneMode, labConfig.mode]);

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
