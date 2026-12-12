import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export class ModelLoader {
  private readonly dracoLoader: DRACOLoader;
  private readonly gltfLoader: GLTFLoader;
  private readonly baseUrl: string;

  constructor() {
    const rawBase = import.meta.env.BASE_URL ?? './';
    this.baseUrl = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;

    this.dracoLoader = new DRACOLoader();
    this.dracoLoader.setDecoderPath(`${this.baseUrl}draco/`);

    this.gltfLoader = new GLTFLoader();
    this.gltfLoader.setDRACOLoader(this.dracoLoader);
  }

  public async loadOptionalGlb(filename: string): Promise<THREE.Group | null> {
    const url = `${this.baseUrl}models/${filename}`;

    try {
      const response = await fetch(url, { method: 'HEAD' });
      const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
      // Guard against Vite SPA fallback returning index.html with 200 OK
      const available =
        response.ok &&
        !contentType.includes('text/html') &&
        !contentType.includes('application/xhtml');
      if (!available) {
        return null;
      }

      const gltf = await this.gltfLoader.loadAsync(url);
      return gltf.scene;
    } catch {
      return null;
    }
  }

  public dispose(): void {
    this.dracoLoader.dispose();
  }
}
