declare module 'pdfmake/build/pdfmake' {
  const pdfMake: {
    vfs?: Record<string, string>;
    addVirtualFileSystem?: (vfs: Record<string, string>) => void;
    createPdf: (docDefinition: unknown) => {
      getBuffer: (cb?: (buffer: Uint8Array) => void) => Promise<Uint8Array> | void;
      download: (fileName?: string) => void;
    };
  };
  export default pdfMake;
}

declare module 'pdfmake/build/vfs_fonts' {
  const pdfFonts: {
    pdfMake?: {
      vfs?: Record<string, string>;
    };
    [key: string]: unknown;
  };
  export default pdfFonts;
}
