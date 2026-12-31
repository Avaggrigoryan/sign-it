import { assetUrl } from "./assetUrl";

/**
 * Pixel work on RGBA bytes taken from a canvas: the scan look, white
 * background removal and finding where the ink is.
 *
 * The fast path is the Rust crate in rust/sign-pixels, compiled to
 * WebAssembly (public/wasm/sign_pixels.wasm). The JavaScript versions below
 * are the same algorithms; they're used if WebAssembly can't be loaded and
 * as the reference the tests compare the Rust build against.
 */

export type Bounds = { minX: number; minY: number; maxX: number; maxY: number };

export interface PixelKernels {
  readonly engine: "wasm" | "js";
  /** In place: `(grey + (c - grey) * saturation) * brightness` per channel. */
  scanTone(rgba: Uint8ClampedArray, saturation: number, brightness: number): void;
  /** In place: luminance >= hi becomes transparent, <= lo is kept, in between fades. */
  whiteToTransparent(rgba: Uint8ClampedArray, hi: number, lo: number): void;
  /** Box around pixels with alpha above `threshold`, or null if there are none. */
  alphaBounds(rgba: Uint8ClampedArray, width: number, height: number, threshold: number): Bounds | null;
}

// ── JavaScript ───────────────────────────────────────────────────────────

export const jsKernels: PixelKernels = {
  engine: "js",
  scanTone(d, saturation, brightness) {
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      const grey = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      d[i]     = (grey + (r - grey) * saturation) * brightness;
      d[i + 1] = (grey + (g - grey) * saturation) * brightness;
      d[i + 2] = (grey + (b - grey) * saturation) * brightness;
    }
  },
  whiteToTransparent(d, hi, lo) {
    for (let i = 0; i < d.length; i += 4) {
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      const keep = lum >= hi ? 0 : lum <= lo ? 1 : (hi - lum) / (hi - lo);
      d[i + 3] = Math.round(d[i + 3] * keep);
    }
  },
  alphaBounds(d, width, height, threshold) {
    let minX = width, minY = height, maxX = -1, maxY = -1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (d[(y * width + x) * 4 + 3] > threshold) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    return maxX < 0 ? null : { minX, minY, maxX, maxY };
  },
};

// ── WebAssembly ──────────────────────────────────────────────────────────

type PixelExports = {
  memory: WebAssembly.Memory;
  alloc(len: number): number;
  dealloc(ptr: number, len: number): void;
  scan_tone(ptr: number, len: number, saturation: number, brightness: number): void;
  white_to_transparent(ptr: number, len: number, hi: number, lo: number): void;
  alpha_bounds(ptr: number, width: number, height: number, threshold: number): number;
};

/** Wraps an instantiated sign_pixels module. */
export function wasmKernels(instance: WebAssembly.Instance): PixelKernels {
  const x = instance.exports as unknown as PixelExports;

  /** Copies `data` into wasm memory, runs `fn` on it, copies it back if asked. */
  function withCopy<T>(data: Uint8ClampedArray, writeBack: boolean, fn: (ptr: number) => T): T {
    const ptr = x.alloc(data.length);
    try {
      // Views are taken after alloc: growing memory detaches older ones.
      new Uint8Array(x.memory.buffer, ptr, data.length).set(data);
      const result = fn(ptr);
      if (writeBack) data.set(new Uint8Array(x.memory.buffer, ptr, data.length));
      return result;
    } finally {
      x.dealloc(ptr, data.length);
    }
  }

  return {
    engine: "wasm",
    scanTone(d, saturation, brightness) {
      withCopy(d, true, ptr => x.scan_tone(ptr, d.length, saturation, brightness));
    },
    whiteToTransparent(d, hi, lo) {
      withCopy(d, true, ptr => x.white_to_transparent(ptr, d.length, hi, lo));
    },
    alphaBounds(d, width, height, threshold) {
      if (d.length < width * height * 4) return null;
      return withCopy(d, false, ptr => {
        const at = x.alpha_bounds(ptr, width, height, threshold);
        const [minX, minY, maxX, maxY] = new Int32Array(x.memory.buffer, at, 4);
        return minX < 0 ? null : { minX, minY, maxX, maxY };
      });
    },
  };
}

export async function instantiatePixels(bytes: BufferSource): Promise<PixelKernels> {
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return wasmKernels(instance);
}

let kernels: Promise<PixelKernels> | null = null;

/** The WebAssembly kernels in the browser, or the JavaScript ones if they can't load. */
export function getPixelKernels(): Promise<PixelKernels> {
  kernels ??= (async () => {
    try {
      if (typeof WebAssembly === "undefined" || typeof fetch === "undefined") return jsKernels;
      const res = await fetch(assetUrl("/wasm/sign_pixels.wasm"));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await instantiatePixels(await res.arrayBuffer());
    } catch (err) {
      console.warn("[pixels] WebAssembly unavailable, using JavaScript", err);
      return jsKernels;
    }
  })();
  return kernels;
}
