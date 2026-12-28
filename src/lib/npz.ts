/** Read one float32 array out of an uncompressed .npz file (which is a plain zip of .npy). */
export function readNpz(buffer: ArrayBuffer, name: string): { data: Float32Array; shape: number[] } {
  const view = new DataView(buffer);
  const text = new TextDecoder('latin1');
  let end = buffer.byteLength - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('The voice file is damaged.');
  let entry = view.getUint32(end + 16, true);
  for (let i = view.getUint16(end + 10, true); i > 0; i--) {
    const nameLength = view.getUint16(entry + 28, true);
    const file = text.decode(new Uint8Array(buffer, entry + 46, nameLength));
    if (file === `${name}.npy`) {
      if (view.getUint16(entry + 10, true) !== 0) throw new Error('The voice file is compressed, which is not supported.');
      const local = view.getUint32(entry + 42, true);
      const npy = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const headerLength = view.getUint16(npy + 8, true);
      const header = text.decode(new Uint8Array(buffer, npy + 10, headerLength));
      if (!header.includes("'<f4'") || header.includes("'fortran_order': True")) throw new Error('Unexpected voice data.');
      const shape = (/'shape': \(([^)]*)\)/.exec(header)?.[1] ?? '').split(',').filter((s) => s.trim()).map(Number);
      const from = npy + 10 + headerLength;
      const length = shape.reduce((a, b) => a * b, 1);
      return { data: new Float32Array(buffer.slice(from, from + length * 4)), shape };
    }
    entry += 46 + nameLength + view.getUint16(entry + 30, true) + view.getUint16(entry + 32, true);
  }
  throw new Error(`There is no voice called ${name} in this model.`);
}
