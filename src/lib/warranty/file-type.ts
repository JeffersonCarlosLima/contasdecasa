export const MAX_WARRANTY_FILE_BYTES = 10 * 1024 * 1024;

export type WarrantyFileKind = { mime: string; ext: string };

/** Detecta pelo conteúdo (não confia no nome nem no tipo enviado). */
export function sniffFile(buf: Uint8Array): WarrantyFileKind | null {
  const at = (i: number) => buf[i];
  if (buf.length >= 5 && at(0) === 0x25 && at(1) === 0x50 && at(2) === 0x44 && at(3) === 0x46 && at(4) === 0x2d) {
    return { mime: "application/pdf", ext: "pdf" };
  }
  if (buf.length >= 3 && at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }
  if (buf.length >= 8 && at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) {
    return { mime: "image/png", ext: "png" };
  }
  if (
    buf.length >= 12 &&
    at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46 &&
    at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50
  ) {
    return { mime: "image/webp", ext: "webp" };
  }
  return null;
}
