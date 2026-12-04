import { describe, expect, it } from "vitest";
import { formatBytes, getReceiptEmptyControl, isAcceptableReceipt, RECEIPT_MAX_BYTES } from "./receipt-utils";

function file(type: string, size: number) {
  return new File([new Uint8Array(size)], "x", { type });
}

describe("comprovante: validação no navegador", () => {
  it("aceita PDF e imagens comuns dentro do limite", () => {
    expect(isAcceptableReceipt(file("application/pdf", 1000))).toBe(true);
    expect(isAcceptableReceipt(file("image/jpeg", 1000))).toBe(true);
    expect(isAcceptableReceipt(file("image/png", RECEIPT_MAX_BYTES))).toBe(true);
    expect(isAcceptableReceipt(file("image/webp", 1000))).toBe(true);
  });

  it("recusa arquivo vazio, grande demais ou de outro tipo", () => {
    expect(isAcceptableReceipt(file("image/png", 0))).toBe(false);
    expect(isAcceptableReceipt(file("image/png", RECEIPT_MAX_BYTES + 1))).toBe(false);
    expect(isAcceptableReceipt(file("text/html", 100))).toBe(false);
    expect(isAcceptableReceipt(file("application/zip", 100))).toBe(false);
  });

  it("formata o tamanho em KB e MB", () => {
    expect(formatBytes(840)).toBe("1 KB");
    expect(formatBytes(150 * 1024)).toBe("150 KB");
    expect(formatBytes(2.5 * 1024 * 1024)).toBe("2,5 MB");
  });

  it("mantém 'Anexar comprovante' visível como botão desabilitado durante o envio", () => {
    expect(getReceiptEmptyControl(true)).toBe("disabled-button");
    expect(getReceiptEmptyControl(false)).toBe("label");
    expect(getReceiptEmptyControl(undefined)).toBe("label");
  });
});
