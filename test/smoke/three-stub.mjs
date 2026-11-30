import { makeProxy } from './proxy.mjs';
const mk = (name) => class { constructor() { return makeProxy(name); } };
export const ACESFilmicToneMapping = 4, BackSide = 1, DoubleSide = 2, ClampToEdgeWrapping = 1001, RepeatWrapping = 1000,
  PCFSoftShadowMap = 2, SRGBColorSpace = 'srgb';
export const Box3 = mk('Box3'), BoxGeometry = mk('BoxGeometry'), BufferAttribute = mk('BufferAttribute'),
  BufferGeometry = mk('BufferGeometry'), CanvasTexture = mk('CanvasTexture'), Color = mk('Color'),
  CylinderGeometry = mk('CylinderGeometry'), DirectionalLight = mk('DirectionalLight'),
  DodecahedronGeometry = mk('DodecahedronGeometry'), Euler = mk('Euler'), ExtrudeGeometry = mk('ExtrudeGeometry'),
  Float32BufferAttribute = mk('Float32BufferAttribute'), FogExp2 = mk('FogExp2'), Group = mk('Group'),
  HemisphereLight = mk('HemisphereLight'), IcosahedronGeometry = mk('IcosahedronGeometry'),
  InstancedMesh = mk('InstancedMesh'), LatheGeometry = mk('LatheGeometry'), Matrix4 = mk('Matrix4'), Mesh = mk('Mesh'),
  MeshBasicMaterial = mk('MeshBasicMaterial'), MeshLambertMaterial = mk('MeshLambertMaterial'),
  MeshPhysicalMaterial = mk('MeshPhysicalMaterial'), MeshStandardMaterial = mk('MeshStandardMaterial'),
  Object3D = mk('Object3D'), OctahedronGeometry = mk('OctahedronGeometry'), PMREMGenerator = mk('PMREMGenerator'),
  PerspectiveCamera = mk('PerspectiveCamera'), PlaneGeometry = mk('PlaneGeometry'), Quaternion = mk('Quaternion'),
  Scene = mk('Scene'), ShaderMaterial = mk('ShaderMaterial'), Shape = mk('Shape'), Sphere = mk('Sphere'),
  SphereGeometry = mk('SphereGeometry'), Sprite = mk('Sprite'), SpriteMaterial = mk('SpriteMaterial'),
  TorusGeometry = mk('TorusGeometry'), Vector2 = mk('Vector2'), Vector3 = mk('Vector3'), WebGLRenderer = mk('WebGLRenderer');
export const RingGeometry = mk('RingGeometry'), AdditiveBlending = 2;

export const HalfFloatType = 1016, RGBAFormat = 1023, LinearFilter = 1006;
export const WebGLRenderTarget = mk('WebGLRenderTarget'), OrthographicCamera = mk('OrthographicCamera');
export const LinearMipmapLinearFilter = 1008, NoColorSpace = '';
export const DataTexture = mk('DataTexture');
export const CircleGeometry = mk('CircleGeometry');
export const UniformsUtils = { clone: (src) => { const o = {}; for (const k in src) o[k] = { value: src[k] && src[k].value }; return o; } };
