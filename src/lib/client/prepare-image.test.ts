import { describe, expect, it, vi } from "vitest";
import {
  HEIC_DECODE_ERROR_MESSAGE,
  JPEG_QUALITY,
  MAX_IMAGE_SIDE_PX,
  PrepareImageError,
  buildJpegFilename,
  calculateTargetDimensions,
  classifyDocumentFile,
  isHeicFile,
  isPrepareImageError,
  prepareImage,
  type Canvas2DContextLike,
  type CanvasLike,
} from "./prepare-image";

function createMockCanvas(options: {
  blobNull?: boolean;
  noContext?: boolean;
  useConvertToBlob?: boolean;
} = {}) {
  const fillRect = vi.fn();
  const drawImage = vi.fn();
  const toBlob = vi.fn((cb: (blob: Blob | null) => void) => {
    cb(options.blobNull ? null : new Blob(["jpeg-bytes"], { type: "image/jpeg" }));
  });
  const convertToBlob = vi.fn(async () => new Blob(["offscreen-jpeg"], { type: "image/jpeg" }));

  const ctx: Canvas2DContextLike = {
    fillStyle: "",
    fillRect,
    drawImage,
  };

  const canvas: CanvasLike = {
    width: 0,
    height: 0,
    getContext: () => (options.noContext ? null : ctx),
    ...(options.useConvertToBlob ? { convertToBlob } : { toBlob }),
  };

  return { canvas, ctx, fillRect, drawImage, toBlob, convertToBlob };
}

describe("classifyDocumentFile e isHeicFile", () => {
  it("classifica PDF por MIME ou extensão quando MIME é vazio/genérico", () => {
    expect(classifyDocumentFile({ name: "boleto.pdf", type: "application/pdf" })).toEqual({
      kind: "pdf",
    });
    expect(classifyDocumentFile({ name: "FATURA.PDF", type: "" })).toEqual({
      kind: "pdf",
    });
    expect(
      classifyDocumentFile({ name: "comprovante.pdf", type: "application/octet-stream" })
    ).toEqual({ kind: "pdf" });
  });

  it("identifica HEIC/HEIF por MIME ou extensão", () => {
    expect(isHeicFile({ name: "IMG_001.HEIC", type: "image/heic" })).toBe(true);
    expect(isHeicFile({ name: "foto.heif", type: "image/heif" })).toBe(true);
    expect(isHeicFile({ name: "IMG_002.heic", type: "" })).toBe(true);
    expect(isHeicFile({ name: "IMG_003.jpg", type: "image/jpeg" })).toBe(false);

    expect(classifyDocumentFile({ name: "IMG_001.HEIC", type: "" })).toEqual({
      kind: "image",
      isHeic: true,
    });
  });

  it("identifica imagens comuns por MIME ou extensão", () => {
    expect(classifyDocumentFile({ name: "foto.jpg", type: "image/jpeg" })).toEqual({
      kind: "image",
      isHeic: false,
    });
    expect(classifyDocumentFile({ name: "print.png", type: "image/png" })).toEqual({
      kind: "image",
      isHeic: false,
    });
    expect(classifyDocumentFile({ name: "scan.webp", type: "" })).toEqual({
      kind: "image",
      isHeic: false,
    });
    expect(classifyDocumentFile({ name: "doc.tiff", type: "application/octet-stream" })).toEqual({
      kind: "image",
      isHeic: false,
    });
  });

  it("rejeita formatos não suportados incluindo SVG e CSV", () => {
    expect(classifyDocumentFile({ name: "extrato.csv", type: "text/csv" })).toEqual({
      kind: "unsupported",
    });
    expect(classifyDocumentFile({ name: "vetor.svg", type: "image/svg+xml" })).toEqual({
      kind: "unsupported",
    });
    expect(classifyDocumentFile({ name: "arquivo.txt", type: "" })).toEqual({
      kind: "unsupported",
    });
  });
});

describe("calculateTargetDimensions", () => {
  it("mantém dimensões quando o lado maior já é <= 2000px", () => {
    expect(calculateTargetDimensions(1200, 800)).toEqual({
      width: 1200,
      height: 800,
      resized: false,
    });
    expect(calculateTargetDimensions(2000, 2000)).toEqual({
      width: 2000,
      height: 2000,
      resized: false,
    });
  });

  it("reduz imagem paisagem mantendo proporção e maior lado = 2000px", () => {
    expect(calculateTargetDimensions(4000, 3000)).toEqual({
      width: 2000,
      height: 1500,
      resized: true,
    });
    expect(calculateTargetDimensions(3024, 1512)).toEqual({
      width: 2000,
      height: 1000,
      resized: true,
    });
  });

  it("reduz imagem retrato mantendo proporção e maior lado = 2000px", () => {
    expect(calculateTargetDimensions(3024, 4032)).toEqual({
      width: 1500,
      height: 2000,
      resized: true,
    });
  });

  it("garante lado mínimo de 1px em imagens extremamente alongadas", () => {
    expect(calculateTargetDimensions(10000, 1)).toEqual({
      width: 2000,
      height: 1,
      resized: true,
    });
  });

  it("rejeita dimensões inválidas", () => {
    expect(() => calculateTargetDimensions(0, 100)).toThrow(RangeError);
    expect(() => calculateTargetDimensions(100, -10)).toThrow(RangeError);
    expect(() => calculateTargetDimensions(Number.NaN, 100)).toThrow(RangeError);
  });
});

describe("buildJpegFilename", () => {
  it("troca a extensão original por .jpg e trata nomes sem extensão", () => {
    expect(buildJpegFilename("IMG_1234.HEIC")).toBe("IMG_1234.jpg");
    expect(buildJpegFilename("comprovante.pix.png")).toBe("comprovante.pix.jpg");
    expect(buildJpegFilename("boleto")).toBe("boleto.jpg");
    expect(buildJpegFilename("   ")).toBe("documento.jpg");
  });
});

describe("prepareImage", () => {
  it("retorna PDF intacto sem decodificar nem abrir canvas", async () => {
    const pdfFile = new File(["%PDF-1.4"], "boleto.pdf", {
      type: "application/pdf",
      lastModified: 1700000000000,
    });
    const decodeImage = vi.fn();
    const createCanvas = vi.fn();

    const result = await prepareImage(pdfFile, { decodeImage, createCanvas });

    expect(result).toBe(pdfFile);
    expect(decodeImage).not.toHaveBeenCalled();
    expect(createCanvas).not.toHaveBeenCalled();
  });

  it("redimensiona imagem grande para <= 2000px, gera JPEG 0.85 e fecha bitmap", async () => {
    const pngFile = new File(["png"], "conta-luz.png", {
      type: "image/png",
      lastModified: 1700000001000,
    });
    const close = vi.fn();
    const mockSource = {} as CanvasImageSource;
    const { canvas, ctx, fillRect, drawImage, toBlob } = createMockCanvas();

    const result = await prepareImage(pngFile, {
      decodeImage: async () => ({
        source: mockSource,
        width: 4000,
        height: 3000,
        close,
      }),
      createCanvas: () => canvas,
    });

    expect(canvas.width).toBe(MAX_IMAGE_SIDE_PX);
    expect(canvas.height).toBe(1500);
    expect(ctx.fillStyle).toBe("#ffffff");
    expect(fillRect).toHaveBeenCalledWith(0, 0, 2000, 1500);
    expect(drawImage).toHaveBeenCalledWith(mockSource, 0, 0, 2000, 1500);
    expect(toBlob).toHaveBeenCalledWith(expect.any(Function), "image/jpeg", JPEG_QUALITY);
    expect(close).toHaveBeenCalledTimes(1);

    expect(result.name).toBe("conta-luz.jpg");
    expect(result.type).toBe("image/jpeg");
    expect(result.lastModified).toBe(1700000001000);
  });

  it("converte HEIC para JPEG 0.85 quando o navegador consegue decodificar", async () => {
    const heicFile = new File(["heic-bytes"], "IMG_9001.HEIC", {
      type: "image/heic",
    });
    const { canvas, convertToBlob } = createMockCanvas({ useConvertToBlob: true });

    const result = await prepareImage(heicFile, {
      decodeImage: async () => ({
        source: {} as CanvasImageSource,
        width: 1600,
        height: 1200,
      }),
      createCanvas: () => canvas,
    });

    expect(canvas.width).toBe(1600);
    expect(canvas.height).toBe(1200);
    expect(convertToBlob).toHaveBeenCalledWith({
      type: "image/jpeg",
      quality: 0.85,
    });
    expect(result.name).toBe("IMG_9001.jpg");
    expect(result.type).toBe("image/jpeg");
  });

  it("devolve erro tipado com mensagem exata em pt-BR quando navegador não decodifica HEIC", async () => {
    const heicFile = new File(["heic-bytes"], "IMG_9002.heic", { type: "" });

    let caught: unknown;
    try {
      await prepareImage(heicFile, {
        decodeImage: async () => {
          throw new DOMException("The source image cannot be decoded.", "EncodingError");
        },
      });
    } catch (err) {
      caught = err;
    }

    expect(isPrepareImageError(caught)).toBe(true);
    expect((caught as PrepareImageError).code).toBe("HEIC_UNSUPPORTED");
    expect((caught as PrepareImageError).message).toBe(
      "Não foi possível abrir esta foto. Tire de novo ou escolha um arquivo JPG ou PNG."
    );
    expect((caught as PrepareImageError).message).toBe(HEIC_DECODE_ERROR_MESSAGE);
  });

  it("devolve erro tipado DECODE_FAILED quando imagem não-HEIC falha ao decodificar", async () => {
    const brokenJpg = new File(["corrupted"], "corrompida.jpg", { type: "image/jpeg" });

    await expect(
      prepareImage(brokenJpg, {
        decodeImage: async () => {
          throw new Error("invalid jpeg");
        },
      })
    ).rejects.toMatchObject({
      name: "PrepareImageError",
      code: "DECODE_FAILED",
    });
  });

  it("devolve erro tipado UNSUPPORTED_TYPE para formato não aceito", async () => {
    const csvFile = new File(["a,b"], "extrato.csv", { type: "text/csv" });

    await expect(prepareImage(csvFile)).rejects.toMatchObject({
      name: "PrepareImageError",
      code: "UNSUPPORTED_TYPE",
    });
  });

  it("fecha o recurso decodificado mesmo se toBlob falhar", async () => {
    const jpgFile = new File(["jpg"], "foto.jpg", { type: "image/jpeg" });
    const close = vi.fn();
    const { canvas } = createMockCanvas({ blobNull: true });

    await expect(
      prepareImage(jpgFile, {
        decodeImage: async () => ({
          source: {} as CanvasImageSource,
          width: 800,
          height: 600,
          close,
        }),
        createCanvas: () => canvas,
      })
    ).rejects.toMatchObject({
      name: "PrepareImageError",
      code: "ENCODE_FAILED",
    });

    expect(close).toHaveBeenCalledTimes(1);
  });
});
