/** Mesmo limite e tipos aceitos no servidor (a checagem final é pelo conteúdo do arquivo). */
export const RECEIPT_MAX_BYTES = 10 * 1024 * 1024;
export const RECEIPT_ACCEPT = "application/pdf,image/jpeg,image/png,image/webp";
export const RECEIPT_ERROR = "Envie um PDF ou uma foto (JPG, PNG ou WebP) de até 10 MB.";

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function isAcceptableReceipt(file: File): boolean {
  return file.size > 0 && file.size <= RECEIPT_MAX_BYTES && RECEIPT_ACCEPT.split(",").includes(file.type);
}

/** Durante o envio ou quando sem permissão, mantém o controle visível como botão desabilitado. */
export function getReceiptEmptyControl(disabled?: boolean): "disabled-button" | "label" {
  return disabled ? "disabled-button" : "label";
}
