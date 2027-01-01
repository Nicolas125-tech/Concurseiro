import { Crop, ImageUp } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  IMAGE_ALT_TEXT_MAX_LENGTH,
  type DraftQuestionAsset,
} from '@guara/core';
import type { ObjectStoragePort } from '@guara/core/ports';
import { renderPdfPageToCanvas } from '@guara/pdf-pipeline';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  Input,
  ToggleGroup,
  ToggleGroupItem,
} from '@guara/design-system';
import {
  encodeCanvasToWebpAsset,
  reencodeImageFileToWebp,
  storeWebpAsset,
} from '../../lib/question-bank-client';

export interface CanvasCropDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly objectStorage: ObjectStoragePort;
  readonly questionNumber: number | undefined;
  readonly examPdfBytes: Uint8Array | null;
  readonly examPageCount: number;
  readonly onAssetAttached: (asset: DraftQuestionAsset) => void;
}

type CropMode = 'upload' | 'pdf';

export function CanvasCropDialog({
  open,
  onOpenChange,
  objectStorage,
  questionNumber,
  examPdfBytes,
  examPageCount,
  onAssetAttached,
}: CanvasCropDialogProps) {
  const defaultAlt = questionNumber
    ? `Figura da questão ${questionNumber}`
    : 'Figura da questão';

  const hasPdf = Boolean(examPdfBytes && examPageCount > 0);
  const [mode, setMode] = useState<CropMode>(hasPdf ? 'pdf' : 'upload');
  const [pageNumber, setPageNumber] = useState(1);
  const [cropX, setCropX] = useState(5);
  const [cropY, setCropY] = useState(10);
  const [cropW, setCropW] = useState(90);
  const [cropH, setCropH] = useState(40);
  const [altText, setAltText] = useState(defaultAlt);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [pdfRendered, setPdfRendered] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!open || mode !== 'pdf' || !examPdfBytes || !canvasRef.current) {
      return;
    }
    let active = true;
    void renderPdfPageToCanvas(examPdfBytes, pageNumber, canvasRef.current, { scale: 1.25 })
      .then(() => {
        if (active) {
          setPdfRendered(true);
          setErrorMessage(null);
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setPdfRendered(false);
          setErrorMessage(
            error instanceof Error
              ? error.message
              : 'Não foi possível renderizar esta página do PDF.',
          );
        }
      });
    return () => {
      active = false;
    };
  }, [open, mode, examPdfBytes, pageNumber]);

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    setErrorMessage(null);
    setSelectedFile(event.target.files?.[0] ?? null);
  }

  async function handleConfirm() {
    setErrorMessage(null);
    const trimmedAlt = altText.trim();
    if (!trimmedAlt) {
      setErrorMessage('Informe uma descrição alternativa para a imagem.');
      return;
    }
    if (trimmedAlt.length > IMAGE_ALT_TEXT_MAX_LENGTH) {
      setErrorMessage(`O texto alternativo deve ter no máximo ${IMAGE_ALT_TEXT_MAX_LENGTH} caracteres.`);
      return;
    }

    setBusy(true);
    try {
      const encoded =
        mode === 'upload'
          ? await (() => {
              if (!selectedFile) {
                throw new Error('Selecione uma imagem PNG, JPEG ou WebP antes de salvar.');
              }
              return reencodeImageFileToWebp(selectedFile);
            })()
          : await (() => {
              const canvas = canvasRef.current;
              if (!canvas || !pdfRendered) {
                throw new Error('Aguarde o carregamento da página do PDF para recortar.');
              }
              const x = (Math.max(0, Math.min(95, cropX)) / 100) * canvas.width;
              const y = (Math.max(0, Math.min(95, cropY)) / 100) * canvas.height;
              const width = (Math.max(5, Math.min(100 - cropX, cropW)) / 100) * canvas.width;
              const height = (Math.max(5, Math.min(100 - cropY, cropH)) / 100) * canvas.height;
              return encodeCanvasToWebpAsset(canvas, { x, y, width, height });
            })();

      await storeWebpAsset(objectStorage, encoded);

      const asset: DraftQuestionAsset = {
        tempId: `asset-${encoded.sha256.slice(0, 16)}`,
        objectKey: encoded.objectKey,
        mimeType: 'image/webp',
        byteSize: encoded.byteSize,
        width: encoded.width,
        height: encoded.height,
        altText: trimmedAlt,
      };
      onAssetAttached(asset);
      onOpenChange(false);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Não foi possível processar a imagem.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(94vw,42rem)]">
        <DialogHeader>
          <DialogTitle>Anexar ou recortar imagem</DialogTitle>
          <DialogDescription>
            Convertemos a imagem localmente para WebP (até 2 MB e 1600×1600 px), sem enviar para
            servidores externos.
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-w-0 flex-col gap-4">
          {hasPdf ? (
            <ToggleGroup
              aria-label="Origem da imagem"
              value={[mode]}
              onValueChange={(values) => {
                const next = values[0];
                if (next === 'pdf' || next === 'upload') {
                  setMode(next);
                  setErrorMessage(null);
                }
              }}
            >
              <ToggleGroupItem value="pdf">
                <Crop data-icon="inline-start" aria-hidden="true" />
                Recortar página do PDF
              </ToggleGroupItem>
              <ToggleGroupItem value="upload">
                <ImageUp data-icon="inline-start" aria-hidden="true" />
                Enviar imagem
              </ToggleGroupItem>
            </ToggleGroup>
          ) : null}

          {errorMessage ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {errorMessage}
            </p>
          ) : null}

          <FieldGroup>
            {mode === 'pdf' && hasPdf ? (
              <div className="flex flex-col gap-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
                  <Field>
                    <FieldLabel htmlFor="crop-page">Página</FieldLabel>
                    <Input
                      id="crop-page"
                      type="number"
                      min={1}
                      max={Math.max(1, examPageCount)}
                      value={pageNumber}
                      onChange={(event) => setPageNumber(Number(event.target.value) || 1)}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="crop-x">X (%)</FieldLabel>
                    <Input
                      id="crop-x"
                      type="number"
                      min={0}
                      max={95}
                      value={cropX}
                      onChange={(event) => setCropX(Number(event.target.value) || 0)}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="crop-y">Y (%)</FieldLabel>
                    <Input
                      id="crop-y"
                      type="number"
                      min={0}
                      max={95}
                      value={cropY}
                      onChange={(event) => setCropY(Number(event.target.value) || 0)}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="crop-w">Largura (%)</FieldLabel>
                    <Input
                      id="crop-w"
                      type="number"
                      min={5}
                      max={100}
                      value={cropW}
                      onChange={(event) => setCropW(Number(event.target.value) || 5)}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="crop-h">Altura (%)</FieldLabel>
                    <Input
                      id="crop-h"
                      type="number"
                      min={5}
                      max={100}
                      value={cropH}
                      onChange={(event) => setCropH(Number(event.target.value) || 5)}
                    />
                  </Field>
                </div>

                <div className="relative max-h-64 overflow-auto border border-border bg-secondary">
                  <canvas
                    ref={canvasRef}
                    aria-label={`Prévia da página ${pageNumber} do PDF`}
                    className="block h-auto max-w-full"
                  />
                </div>
              </div>
            ) : (
              <Field>
                <FieldLabel htmlFor="question-image-upload">
                  Arquivo de imagem (PNG, JPEG ou WebP)
                </FieldLabel>
                <input
                  id="question-image-upload"
                  type="file"
                  accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
                  onChange={handleFileChange}
                  className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground file:mr-3 file:border-0 file:bg-secondary file:px-3 file:py-1 file:text-xs file:font-semibold file:text-secondary-foreground"
                />
                <FieldDescription>
                  Limite máximo de 2 MB. O conteúdo é reencodado localmente para WebP.
                </FieldDescription>
              </Field>
            )}

            <Field>
              <FieldLabel htmlFor="question-image-alt">Texto alternativo (obrigatório)</FieldLabel>
              <Input
                id="question-image-alt"
                maxLength={IMAGE_ALT_TEXT_MAX_LENGTH}
                value={altText}
                onChange={(event) => setAltText(event.target.value)}
                placeholder="Descreva brevemente a figura, tabela ou gráfico"
              />
              <FieldDescription>
                {altText.trim().length}/{IMAGE_ALT_TEXT_MAX_LENGTH} caracteres.
              </FieldDescription>
            </Field>
          </FieldGroup>
        </div>

        <DialogFooter>
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancelar
          </Button>
          <Button type="button" variant="default" onClick={() => void handleConfirm()} disabled={busy}>
            {busy ? 'Processando…' : 'Anexar imagem'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
