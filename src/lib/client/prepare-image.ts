export const MAX_IMAGE_SIDE_PX = 2000;
export const JPEG_QUALITY = 0.85;
export const HEIC_DECODE_ERROR_MESSAGE =
  "Não foi possível abrir esta foto. Tire de novo ou escolha um arquivo JPG ou PNG.";

export type PrepareImageErrorCode =
  | "UNSUPPORTED_TYPE"
  | "HEIC_UNSUPPORTED"
  | "DECODE_FAILED"
  | "CANVAS_UNAVAILABLE"
  | "ENCODE_FAILED";

export class PrepareImageError extends Error {
  readonly code: PrepareImageErrorCode;

  constructor(code: PrepareImageErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "PrepareImageError";
    this.code = code;
  }
}

export function isPrepareImageError(err: unknown): err is PrepareImageError {
  return err instanceof PrepareImageError;
}

export type FileClassification =
  | { kind: "pdf" }
  | { kind: "image"; isHeic: boolean }
  | { kind: "unsupported" };

export interface TargetDimensions {
  width: number;
  height: number;
  resized: boolean;
}

export interface DecodedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  close?: () => void;
}

export interface Canvas2DContextLike {
  fillStyle: string | CanvasGradient | CanvasPattern;
  fillRect(x: number, y: number, w: number, h: number): void;
  drawImage(image: CanvasImageSource, dx: number, dy: number, dw: number, dh: number): void;
}

export interface CanvasLike {
  width: number;
  height: number;
  getContext(contextId: "2d"): Canvas2DContextLike | null;
  toBlob?: (callback: (blob: Blob | null) => void, type?: string, quality?: number) => void;
  convertToBlob?: (options?: { type?: string; quality?: number }) => Promise<Blob>;
}

export interface PrepareImageOptions {
  maxSide?: number;
  quality?: number;
  decodeImage?: (file: File) => Promise<DecodedImage>;
  createCanvas?: () => CanvasLike | null;
}

const HEIC_MIMES = new Set([
  "image/heic",
  "image/heif",
  "image/heic-sequence",
  "image/heif-sequence",
]);

const HEIC_EXTS = new Set([".heic", ".heif"]);

const RASTER_IMAGE_EXTS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".tif",
  ".tiff",
  ".bmp",
  ".gif",
  ".avif",
]);

function getExtension(filename: string): string {
  const clean = filename.trim().toLowerCase();
  const dotIdx = clean.lastIndexOf(".");
  return dotIdx > 0 ? clean.slice(dotIdx) : "";
}

function normalizeMime(type: string): string {
  return type.split(";")[0]?.trim().toLowerCase() ?? "";
}

export function isHeicFile(file: Pick<File, "name" | "type">): boolean {
  const mime = normalizeMime(file.type);
  const ext = getExtension(file.name);
  if (HEIC_MIMES.has(mime)) return true;
  if (HEIC_EXTS.has(ext) && (mime === "" || mime === "application/octet-stream" || mime.startsWith("image/"))) {
    return true;
  }
  return false;
}

export function classifyDocumentFile(file: Pick<File, "name" | "type">): FileClassification {
  const mime = normalizeMime(file.type);
  const ext = getExtension(file.name);

  if (mime === "application/pdf") {
    return { kind: "pdf" };
  }
  if ((mime === "" || mime === "application/octet-stream") && ext === ".pdf") {
    return { kind: "pdf" };
  }

  if (isHeicFile(file)) {
    return { kind: "image", isHeic: true };
  }

  if (mime.startsWith("image/") && mime !== "image/svg+xml") {
    return { kind: "image", isHeic: false };
  }

  if ((mime === "" || mime === "application/octet-stream") && RASTER_IMAGE_EXTS.has(ext)) {
    return { kind: "image", isHeic: false };
  }

  return { kind: "unsupported" };
}

export function calculateTargetDimensions(
  width: number,
  height: number,
  maxSide: number = MAX_IMAGE_SIDE_PX
): TargetDimensions {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new RangeError("Dimensões da imagem devem ser maiores que zero.");
  }
  if (!Number.isFinite(maxSide) || maxSide < 1) {
    throw new RangeError("Lado máximo deve ser pelo menos 1 pixel.");
  }

  const srcWidth = Math.round(width);
  const srcHeight = Math.round(height);
  const maxLimit = Math.round(maxSide);

  if (srcWidth <= maxLimit && srcHeight <= maxLimit) {
    return { width: srcWidth, height: srcHeight, resized: false };
  }

  if (srcWidth >= srcHeight) {
    return {
      width: maxLimit,
      height: Math.max(1, Math.round((srcHeight * maxLimit) / srcWidth)),
      resized: true,
    };
  }

  return {
    width: Math.max(1, Math.round((srcWidth * maxLimit) / srcHeight)),
    height: maxLimit,
    resized: true,
  };
}

export function buildJpegFilename(originalName: string): string {
  const trimmed = originalName.trim();
  if (!trimmed) return "documento.jpg";
  const dotIdx = trimmed.lastIndexOf(".");
  const base = dotIdx > 0 ? trimmed.slice(0, dotIdx) : trimmed;
  return `${base}.jpg`;
}

async function decodeWithHtmlImage(file: File): Promise<DecodedImage> {
  if (
    typeof Image === "undefined" ||
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function"
  ) {
    throw new Error("HTMLImageElement indisponível");
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("Falha ao carregar imagem"));
      element.src = objectUrl;
    });

    if (typeof img.decode === "function") {
      try {
        await img.decode();
      } catch {
        // onload já confirmou os pixels quando decode() falha em alguns navegadores
      }
    }

    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      close: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

async function defaultDecodeImage(file: File): Promise<DecodedImage> {
  if (typeof globalThis.createImageBitmap === "function") {
    try {
      const bitmap = await globalThis.createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        close: () => {
          if (typeof bitmap.close === "function") {
            bitmap.close();
          }
        },
      };
    } catch (bitmapErr) {
      if (typeof Image !== "undefined") {
        return decodeWithHtmlImage(file);
      }
      throw bitmapErr;
    }
  }

  return decodeWithHtmlImage(file);
}

function defaultCreateCanvas(): CanvasLike | null {
  if (typeof document !== "undefined" && typeof document.createElement === "function") {
    return document.createElement("canvas");
  }
  if (typeof OffscreenCanvas !== "undefined") {
    return new OffscreenCanvas(1, 1);
  }
  return null;
}

async function canvasToJpegBlob(canvas: CanvasLike, quality: number): Promise<Blob> {
  if (typeof canvas.toBlob === "function") {
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob?.((result) => resolve(result), "image/jpeg", quality);
    });
    if (!blob) {
      throw new PrepareImageError(
        "ENCODE_FAILED",
        "Não foi possível preparar a imagem para envio."
      );
    }
    return blob;
  }

  if (typeof canvas.convertToBlob === "function") {
    return canvas.convertToBlob({ type: "image/jpeg", quality });
  }

  throw new PrepareImageError(
    "CANVAS_UNAVAILABLE",
    "O navegador não suporta preparação de imagem via canvas."
  );
}

/**
 * Prepara o documento selecionado no navegador antes do envio ao servidor:
 * - PDF passa intacto.
 * - Imagens (incluindo HEIC quando decodificável pelo navegador) são reduzidas
 *   para o maior lado <= 2000px e convertidas para JPEG qualidade 0,85.
 * - HEIC não decodificável lança PrepareImageError("HEIC_UNSUPPORTED") em pt-BR.
 */
export async function prepareImage(
  file: File,
  options: PrepareImageOptions = {}
): Promise<File> {
  const classification = classifyDocumentFile(file);

  if (classification.kind === "pdf") {
    return file;
  }

  if (classification.kind === "unsupported") {
    throw new PrepareImageError(
      "UNSUPPORTED_TYPE",
      "Formato não aceito. Envie um PDF ou uma imagem (JPG, PNG, WebP, TIFF ou HEIC)."
    );
  }

  const maxSide = options.maxSide ?? MAX_IMAGE_SIDE_PX;
  const quality = options.quality ?? JPEG_QUALITY;
  const decodeImage = options.decodeImage ?? defaultDecodeImage;
  const createCanvas = options.createCanvas ?? defaultCreateCanvas;

  let decoded: DecodedImage;
  try {
    decoded = await decodeImage(file);
  } catch (err) {
    if (classification.isHeic) {
      throw new PrepareImageError("HEIC_UNSUPPORTED", HEIC_DECODE_ERROR_MESSAGE, {
        cause: err,
      });
    }
    throw new PrepareImageError(
      "DECODE_FAILED",
      "Não foi possível abrir esta imagem. Tente outro arquivo JPG, PNG ou PDF.",
      { cause: err }
    );
  }

  try {
    if (decoded.width <= 0 || decoded.height <= 0) {
      if (classification.isHeic) {
        throw new PrepareImageError("HEIC_UNSUPPORTED", HEIC_DECODE_ERROR_MESSAGE);
      }
      throw new PrepareImageError(
        "DECODE_FAILED",
        "Não foi possível abrir esta imagem. Tente outro arquivo JPG, PNG ou PDF."
      );
    }

    const { width, height } = calculateTargetDimensions(
      decoded.width,
      decoded.height,
      maxSide
    );

    const canvas = createCanvas();
    if (!canvas) {
      throw new PrepareImageError(
        "CANVAS_UNAVAILABLE",
        "O navegador não suporta preparação de imagem via canvas."
      );
    }

    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new PrepareImageError(
        "CANVAS_UNAVAILABLE",
        "Não foi possível iniciar o canvas para preparar a imagem."
      );
    }

    // Evita fundo preto ao converter PNG/WebP transparente para JPEG
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(decoded.source, 0, 0, width, height);

    const blob = await canvasToJpegBlob(canvas, quality);

    return new File([blob], buildJpegFilename(file.name), {
      type: "image/jpeg",
      lastModified: file.lastModified,
    });
  } finally {
    decoded.close?.();
  }
}
