/** Every model in the comparison. Files are pinned to an exact revision, and checked by size. */

export type EngineKind = 'phonon' | 'kitten' | 'kokoro' | 'supertonic';

export interface ModelFile {
  /** Short name the engine asks for. */
  key: string;
  url: string;
  bytes: number;
}

export interface Voice {
  id: string;
  name: string;
  /** Files only this voice needs. */
  files?: ModelFile[];
}

export interface Model {
  id: string;
  name: string;
  kind: EngineKind;
  files: ModelFile[];
  voices: [Voice, Voice];
  license: string;
  licenseNote?: string;
  maintenance: string;
  /** Why WebGPU is not attempted, when it is not. */
  noWebGPU?: string;
}

const hf = (repo: string, revision: string) => (path: string) =>
  `https://huggingface.co/${repo}/resolve/${revision}/${path}`;

const phonon = hf('gradium/phonon-31m-en', '92741c5b07d085ff840e26fea8ce43110b87852f');
const phononVoices = hf('gradium/phonon-voices', '6eb682034a8b7ddf8b0cc14664975b93f1bcb403');
const mini = hf('KittenML/kitten-tts-2-mini', '8e89ae2a718ee4bb893c67d67657e520e6112faf');
const nano = hf('KittenML/kitten-tts-2-nano', '0843ae614780b04e4260c91b601e374c4b81250d');
const kokoro = hf('onnx-community/Kokoro-82M-v1.0-ONNX', '1939ad2a8e416c0acfeecc08a694d14ef25f2231');
const supertonic = hf('danyalmalik/Supertonic-3-ONNX-WebGPU', 'aed039b76a7472220e9d89f3ef537f7e2ff077a7');

const KITTEN_NO_WEBGPU =
  'The published file has a 64-bit step that WebGPU cannot do, and ONNX Runtime refuses to load it.';

export const MODELS: Model[] = [
  {
    id: 'phonon-31m',
    name: 'Phonon 31M',
    kind: 'phonon',
    files: [
      { key: 'weights', url: phonon('model.q8.gguf'), bytes: 64512352 },
      { key: 'config', url: phonon('config.json'), bytes: 4634 },
      { key: 'tokenizer', url: phonon('tokenizer.json'), bytes: 277967 },
    ],
    voices: [
      { id: 'Everly', name: 'Everly', files: [{ key: 'voice:Everly', url: phononVoices('voices/vjFyp2BcCyTlUmYb.safetensors'), bytes: 256136 }] },
      { id: 'Hugh', name: 'Hugh', files: [{ key: 'voice:Hugh', url: phononVoices('voices/YyKcxPG7iIgS3jsK.safetensors'), bytes: 256136 }] },
    ],
    license: 'Apache 2.0',
    maintenance: 'Very active (December 2026)',
  },
  {
    id: 'kitten-2-mini',
    name: 'Kitten TTS 2 Mini',
    kind: 'kitten',
    files: [
      { key: 'model', url: mini('kitten_tts_2_mini.onnx'), bytes: 82711386 },
      { key: 'vocab', url: mini('vocab.json'), bytes: 1324 },
      { key: 'voices', url: mini('voices_en.npz'), bytes: 5747328 },
    ],
    voices: [
      { id: 'grace', name: 'Grace' },
      { id: 'vincent', name: 'Vincent' },
    ],
    license: 'Apache 2.0',
    maintenance: 'Active (December 2026)',
    noWebGPU: KITTEN_NO_WEBGPU,
  },
  {
    id: 'kitten-2-nano',
    name: 'Kitten TTS 2 Nano',
    kind: 'kitten',
    files: [
      { key: 'model', url: nano('kitten_tts_2_nano_en.onnx'), bytes: 17364795 },
      { key: 'vocab', url: nano('vocab.json'), bytes: 1313 },
      { key: 'voices', url: nano('voices_en.npz'), bytes: 5224846 },
    ],
    voices: [
      { id: 'grace', name: 'Grace' },
      { id: 'vincent', name: 'Vincent' },
    ],
    license: 'Apache 2.0',
    maintenance: 'Active (December 2026)',
    noWebGPU: KITTEN_NO_WEBGPU,
  },
  {
    id: 'supertonic-3',
    name: 'Supertonic 3 (compressed)',
    kind: 'supertonic',
    files: [
      { key: 'duration', url: supertonic('onnx/duration_predictor.onnx'), bytes: 1058573 },
      { key: 'text', url: supertonic('onnx/text_encoder.onnx'), bytes: 9518425 },
      { key: 'vector', url: supertonic('onnx/vector_estimator.onnx'), bytes: 70634099 },
      { key: 'vocoder', url: supertonic('onnx/vocoder.onnx'), bytes: 28762717 },
      { key: 'config', url: supertonic('onnx/tts.json'), bytes: 8253 },
      { key: 'indexer', url: supertonic('onnx/unicode_indexer.json'), bytes: 277676 },
    ],
    voices: [
      { id: 'F5', name: 'F5', files: [{ key: 'voice:F5', url: supertonic('voice_styles/F5.json'), bytes: 291479 }] },
      { id: 'M5', name: 'M5', files: [{ key: 'voice:M5', url: supertonic('voice_styles/M5.json'), bytes: 291469 }] },
    ],
    license: 'OpenRAIL-M',
    licenseNote: 'Personal use is fine; it bans a list of harmful uses.',
    maintenance: 'Discontinued: archived by its makers in September 2026',
  },
  {
    id: 'kokoro-82m',
    name: 'Kokoro 82M',
    kind: 'kokoro',
    files: [
      { key: 'model', url: kokoro('onnx/model_quantized.onnx'), bytes: 92361116 },
      { key: 'vocab', url: kokoro('tokenizer.json'), bytes: 3497 },
    ],
    voices: [
      { id: 'af_heart', name: 'Heart', files: [{ key: 'voice:af_heart', url: kokoro('voices/af_heart.bin'), bytes: 522240 }] },
      { id: 'am_michael', name: 'Michael', files: [{ key: 'voice:am_michael', url: kokoro('voices/am_michael.bin'), bytes: 522240 }] },
    ],
    license: 'Apache 2.0',
    maintenance: 'Stable, little changed since early 2025',
    noWebGPU: 'Its WebGPU version is a 325 MB download, and several developers report that it crashes iPhone Safari.',
  },
];

export const modelById = (id: string): Model => {
  const model = MODELS.find((m) => m.id === id);
  if (!model) throw new Error(`Unknown model ${id}`);
  return model;
};

export const filesFor = (model: Model, voiceIds = model.voices.map((v) => v.id)): ModelFile[] => [
  ...model.files,
  ...model.voices.filter((v) => voiceIds.includes(v.id)).flatMap((v) => v.files ?? []),
];
