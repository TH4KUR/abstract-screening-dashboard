declare module 'npm:jszip@3.10.1' {
  const JSZip: {
    loadAsync(data: Uint8Array): Promise<{
      files: Record<string, unknown>;
      file(name: string): unknown;
    }>;
  };
  export default JSZip;
}

