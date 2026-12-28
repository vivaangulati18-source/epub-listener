// The two things the tests borrow from Node, so its other types stay out of the app.
declare module 'node:zlib' {
  export function deflateRawSync(data: Uint8Array): Uint8Array;
}
declare module 'node:buffer' {
  export const Blob: typeof globalThis.Blob;
}
