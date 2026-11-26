"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type {
  CategoryOption,
  CurrentMember,
  MemberOption,
  PaymentMethodOption,
} from "@/app/(app)/despesas/_form/types";
import {
  scanDocumentAction,
  type ScanDocumentActionResult,
} from "@/app/(app)/escanear/actions";
import { isPrepareImageError, prepareImage } from "@/lib/client/prepare-image";
import { MultiBoletoReview } from "./MultiBoletoReview";
import { ReceiptReview } from "./ReceiptReview";
import { ScanErrorCard } from "./ScanErrorCard";
import { ScanUploadStep, type ScanDocKindChoice } from "./ScanUploadStep";
import { SingleBoletoReview } from "./SingleBoletoReview";
import {
  buildBoletoDrafts,
  runWithAbort,
  type BoletoDraftItem,
} from "./boleto-helpers";

const QUEUE_MESSAGE_DELAY_MS = 4000;
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export interface ScanClientProps {
  currentMember: CurrentMember & { role: "dono" | "admin" | "membro" };
  defaultSplitRule: string;
  categories: CategoryOption[];
  paymentMethods: PaymentMethodOption[];
  members: MemberOption[];
  closedMonths: string[];
  initialMonth: string;
}

type ScanFlowStep = "upload" | "error" | "review";

type ScanSuccessResponse = Extract<ScanDocumentActionResult, { ok: true }>;

export function ScanClient({
  currentMember,
  defaultSplitRule,
  categories,
  paymentMethods,
  members,
  closedMonths,
  initialMonth,
}: ScanClientProps) {
  const router = useRouter();

  const [step, setStep] = useState<ScanFlowStep>("upload");
  const [kind, setKind] = useState<ScanDocKindChoice>("boleto");
  const [rawFile, setRawFile] = useState<File | null>(null);
  const [preparedFile, setPreparedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [isPreparing, setIsPreparing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isQueued, setIsQueued] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<ScanSuccessResponse | null>(null);
  const [boletoDrafts, setBoletoDrafts] = useState<BoletoDraftItem[]>([]);

  const abortControllerRef = useRef<AbortController | null>(null);
  const queueTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const revokePreview = () => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreviewUrl(null);
  };

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      if (queueTimerRef.current) {
        clearTimeout(queueTimerRef.current);
      }
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    };
  }, []);

  const backToExpensesHref = `/despesas?mes=${initialMonth}`;
  const manualHref = `/despesas/nova?mes=${initialMonth}`;

  const handleFileSelect = async (selected: File | null) => {
    setFileError(null);
    setScanError(null);

    if (!selected) {
      revokePreview();
      setRawFile(null);
      setPreparedFile(null);
      return;
    }

    setRawFile(selected);
    setPreparedFile(null);
    setIsPreparing(true);

    try {
      const processed = await prepareImage(selected);

      if (processed.size > MAX_UPLOAD_BYTES) {
        revokePreview();
        setFileError("O arquivo passa de 10 MB. Envie uma imagem ou PDF menor.");
        return;
      }

      revokePreview();
      if (processed.type.startsWith("image/")) {
        const nextUrl = URL.createObjectURL(processed);
        previewUrlRef.current = nextUrl;
        setPreviewUrl(nextUrl);
      }
      setPreparedFile(processed);
    } catch (err) {
      revokePreview();
      if (isPrepareImageError(err)) {
        setFileError(err.message);
      } else {
        setFileError(
          "Não foi possível abrir este arquivo. Envie uma foto ou PDF sem senha (JPG, PNG, WebP, TIFF, HEIC ou PDF)."
        );
      }
    } finally {
      setIsPreparing(false);
    }
  };

  const executeScan = async () => {
    const fileToSend = preparedFile ?? rawFile;
    if (!fileToSend || isSubmitting || isPreparing) return;

    setScanError(null);
    setStep("upload");
    setIsSubmitting(true);
    setIsQueued(false);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    if (queueTimerRef.current) {
      clearTimeout(queueTimerRef.current);
    }
    queueTimerRef.current = setTimeout(() => {
      setIsQueued(true);
    }, QUEUE_MESSAGE_DELAY_MS);

    try {
      const formData = new FormData();
      formData.append("file", fileToSend);
      formData.append("kind", kind);

      const outcome = await runWithAbort(
        () => scanDocumentAction(formData),
        controller.signal
      );

      if (outcome.aborted) {
        return;
      }

      const res = outcome.value;
      if (!res.ok) {
        setScanError(res.error);
        setStep("error");
        return;
      }

      setScanResult(res);

      if (res.scan.kind === "boletos") {
        const drafts = buildBoletoDrafts({
          items: res.scan.items,
          itemMetaById: res.itemMetaById,
          defaultOwnerMemberId: currentMember.id,
          defaultCategoryId: categories[0]?.id ?? "",
          fallbackMonth: initialMonth,
        });
        setBoletoDrafts(drafts);
      }

      setStep("review");
    } catch {
      if (!controller.signal.aborted) {
        setScanError(
          "Não conseguimos ler este documento. Tente uma foto mais nítida ou preencha à mão."
        );
        setStep("error");
      }
    } finally {
      if (queueTimerRef.current) {
        clearTimeout(queueTimerRef.current);
        queueTimerRef.current = null;
      }
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setIsSubmitting(false);
      setIsQueued(false);
    }
  };

  const handleStep1Cancel = () => {
    if (isSubmitting) {
      abortControllerRef.current?.abort();
      if (queueTimerRef.current) {
        clearTimeout(queueTimerRef.current);
        queueTimerRef.current = null;
      }
      setIsSubmitting(false);
      setIsQueued(false);
      return;
    }
    router.push(backToExpensesHref);
  };

  const handleChangeDocument = () => {
    setScanError(null);
    setScanResult(null);
    setBoletoDrafts([]);
    setStep("upload");
  };

  const handleCancelFlow = () => {
    router.push(backToExpensesHref);
  };

  const handleSuccessRedirect = (params: {
    month: string;
    kind: "boleto" | "boletos" | "receipt-matched" | "receipt-created";
    count?: number;
    hasDuplicateWarning?: boolean;
  }) => {
    const query = new URLSearchParams({
      mes: params.month,
      scan: params.kind,
    });
    if (params.count && params.count > 1) {
      query.set("qtd", String(params.count));
    }
    if (params.hasDuplicateWarning) {
      query.set("duplicada", "1");
    }
    router.push(`/despesas?${query.toString()}`);
  };

  return (
    <>
      {/* No celular o título visível está no cabeçalho móvel; o h1 fica só para leitores de tela. */}
      <h1 className="cc-sr-only cc-only-sm">Escanear documento</h1>
      <div className="cc-top cc-hide-sm">
        <div className="cc-top__titles">
          <Link
            href={backToExpensesHref}
            className="label"
            style={{ color: "var(--brand-ink)", textDecoration: "none" }}
          >
            ← Despesas
          </Link>
          <h1 className="heading">Escanear documento</h1>
        </div>
      </div>

      {step === "upload" && (
        <ScanUploadStep
          kind={kind}
          onKindChange={setKind}
          file={rawFile}
          previewUrl={previewUrl}
          fileError={fileError}
          isPreparing={isPreparing}
          isSubmitting={isSubmitting}
          isQueued={isQueued}
          onFileSelect={handleFileSelect}
          onSubmit={executeScan}
          onCancel={handleStep1Cancel}
        />
      )}

      {step === "error" && scanError && (
        <ScanErrorCard
          message={scanError}
          fileName={rawFile?.name ?? null}
          manualHref={manualHref}
          onRetry={executeScan}
          onBackToStep1={() => {
            setScanError(null);
            setStep("upload");
          }}
        />
      )}

      {step === "review" && scanResult?.scan.kind === "boletos" && (
        <>
          {boletoDrafts.length <= 1 && boletoDrafts[0] ? (
            <SingleBoletoReview
              initialDraft={boletoDrafts[0]}
              currentMember={currentMember}
              defaultSplitRule={defaultSplitRule}
              categories={categories}
              paymentMethods={paymentMethods}
              members={members}
              closedMonths={closedMonths}
              initialMonth={initialMonth}
              onChangeDocument={handleChangeDocument}
              onCancel={handleCancelFlow}
              onSuccess={({ month, kind: okKind, count, hasDuplicateWarning }) =>
                handleSuccessRedirect({
                  month,
                  kind: okKind,
                  count,
                  hasDuplicateWarning,
                })
              }
            />
          ) : (
            <MultiBoletoReview
              initialDrafts={boletoDrafts}
              hasPartialFailure={scanResult.scan.hasPartialFailure}
              currentMember={currentMember}
              defaultSplitRule={defaultSplitRule}
              categories={categories}
              paymentMethods={paymentMethods}
              members={members}
              closedMonths={closedMonths}
              initialMonth={initialMonth}
              onChangeDocument={handleChangeDocument}
              onCancel={handleCancelFlow}
              onSuccess={({ month, kind: okKind, count, hasDuplicateWarning }) =>
                handleSuccessRedirect({
                  month,
                  kind: okKind,
                  count,
                  hasDuplicateWarning,
                })
              }
            />
          )}
        </>
      )}

      {step === "review" && scanResult?.scan.kind === "comprovante" && (
        <ReceiptReview
          scan={scanResult.scan}
          matches={scanResult.matches}
          suggestion={scanResult.suggestion}
          duplicateExpense={scanResult.duplicateExpense}
          currentMember={currentMember}
          defaultSplitRule={defaultSplitRule}
          categories={categories}
          paymentMethods={paymentMethods.map((pm) => ({
            id: pm.id,
            name: pm.name,
            type: pm.type ?? "outro",
            archived: Boolean(pm.archived),
            closingDay: pm.closingDay ?? null,
            dueDay: pm.dueDay ?? null,
          }))}
          members={members}
          closedMonths={closedMonths}
          initialMonth={initialMonth}
          onChangeDocument={handleChangeDocument}
          onCancel={handleCancelFlow}
          onSuccess={({ month, kind: receiptKind, duplicateWarning }) =>
            handleSuccessRedirect({
              month,
              kind: receiptKind,
              hasDuplicateWarning: Boolean(duplicateWarning),
            })
          }
        />
      )}
    </>
  );
}
