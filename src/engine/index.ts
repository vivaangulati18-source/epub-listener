import type { Model } from './models';
import type { Backend, Limits, TTSEngine } from './types';
import { PhononEngine } from './phonon';
import { OnnxEngine } from './onnx';

export function createEngine(model: Model, backend: Backend, limits?: Limits): TTSEngine {
  return model.kind === 'phonon' ? new PhononEngine(model, backend) : new OnnxEngine(model, backend, limits);
}

export const hasWebGPU = (): boolean => 'gpu' in navigator;
/** The feature that lets ONNX Runtime use WebGPU without its memory-hungry workaround. */
export const hasJSPI = (): boolean => 'Suspending' in WebAssembly;

/** What to try for a model on this device, best first, and why WebGPU is left out if it is. */
export function backendsFor(model: Model): { backends: Backend[]; skipped?: string } {
  if (model.noWebGPU) return { backends: ['wasm'], skipped: model.noWebGPU };
  if (!hasWebGPU()) return { backends: ['wasm'], skipped: 'This version of iOS does not offer WebGPU to web pages.' };
  if (model.kind !== 'phonon' && !hasJSPI()) {
    return {
      backends: ['wasm'],
      skipped: 'On iOS before 27, the WebGPU version of this model’s runtime uses so much memory that iOS closes the page.',
    };
  }
  return { backends: ['webgpu', 'wasm'] };
}
