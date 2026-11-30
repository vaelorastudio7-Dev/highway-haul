import * as THREE from 'three';

/** Soft dark ellipse under the truck. Used instead of a shadow map on Low, where shadows are off. */
export class BlobShadow {
  constructor(scene, width = 2.8, length = 6.6) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 31);
    g.addColorStop(0, 'rgba(0,0,0,0.55)');
    g.addColorStop(0.6, 'rgba(0,0,0,0.32)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    this.material = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      fog: true,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), this.material);
    this.mesh.scale.set(width, 1, length);
    this.mesh.renderOrder = 1;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  setSize(width, length) {
    this.mesh.scale.set(width, 1, length);
  }

  set visible(v) {
    this.mesh.visible = v;
  }

  /** root: the truck's Object3D (its orientation already follows the ground); y: ground height under it. */
  update(root, y) {
    if (!this.mesh.visible) return;
    this.mesh.position.set(root.position.x, y + 0.06, root.position.z);
    this.mesh.quaternion.copy(root.quaternion);
  }
}

/** Tall translucent light column + ground ring marking the current destination in the 3D world. */
export class Beacon {
  constructor(scene) {
    this.group = new THREE.Group();
    this.group.visible = false;
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffb02e,
      transparent: true,
      opacity: 0.26,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.column = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 80, 16, 1, true), mat);
    this.column.position.y = 40;
    this.ring = new THREE.Mesh(new THREE.RingGeometry(5, 6.4, 32).rotateX(-Math.PI / 2), mat.clone());
    this.ring.position.y = 0.4;
    this.group.add(this.column, this.ring);
    scene.add(this.group);
    this.t = 0;
  }

  setTarget(x, y, z) {
    this.group.position.set(x, y, z);
    this.group.visible = true;
  }

  hide() {
    this.group.visible = false;
  }

  update(dt) {
    if (!this.group.visible) return;
    this.t += dt;
    const k = 1 + 0.18 * Math.sin(this.t * 2.4);
    this.ring.scale.set(k, 1, k);
    this.column.material.opacity = 0.2 + 0.08 * Math.sin(this.t * 1.7);
  }
}
