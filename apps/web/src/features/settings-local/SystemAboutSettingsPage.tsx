import { FileText, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  buttonVariants,
  cn,
} from '@guara/design-system';

const APP_VERSION = '0.1.0';

type LegalDocKind = 'terms' | 'privacy' | null;

export function SystemAboutSettingsPage() {
  const [openDoc, setOpenDoc] = useState<LegalDocKind>(null);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1 border-b border-border pb-3">
        <h2 className="font-display text-xl font-bold tracking-tight text-foreground">
          Notificações e sistema
        </h2>
        <p className="prose-measure text-sm text-muted-foreground">
          Consulte informações da versão instalada, termos de uso e política de privacidade local.
        </p>
      </div>

      <section
        aria-labelledby="titulo-sobre"
        className="flex flex-col gap-3 border-b border-border pb-6"
      >
        <h3
          id="titulo-sobre"
          className="font-display text-lg font-bold tracking-tight text-foreground"
        >
          Sobre
        </h3>
        <dl className="flex flex-col divide-y divide-border text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
            <dt className="text-muted-foreground">Aplicativo</dt>
            <dd className="font-semibold text-foreground">Guará</dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
            <dt className="text-muted-foreground">Versão</dt>
            <dd data-testid="app-version" className="font-mono tabular text-foreground">
              {APP_VERSION}
            </dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
            <dt className="text-muted-foreground">Armazenamento</dt>
            <dd className="text-foreground">Local neste navegador</dd>
          </div>
        </dl>
      </section>

      <section aria-labelledby="titulo-documentos" className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h3
            id="titulo-documentos"
            className="font-display text-lg font-bold tracking-tight text-foreground"
          >
            Documentos locais
          </h3>
          <p className="prose-measure text-sm text-muted-foreground">
            Disponíveis mesmo sem conexão com a internet.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="secondary" size="md" onClick={() => setOpenDoc('terms')}>
            <FileText className="size-4" aria-hidden="true" />
            Ler Termos de Uso
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="md"
            onClick={() => setOpenDoc('privacy')}
          >
            <ShieldCheck className="size-4" aria-hidden="true" />
            Ler Política de Privacidade
          </Button>
        </div>
      </section>

      <Dialog
        open={openDoc !== null}
        onOpenChange={(open) => {
          if (!open) {
            setOpenDoc(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {openDoc === 'privacy' ? 'Política de Privacidade' : 'Termos de Uso'}
            </DialogTitle>
            <DialogDescription>
              {openDoc === 'privacy'
                ? 'Como seus dados são tratados no modo local do Guará.'
                : 'Condições básicas de uso do aplicativo neste dispositivo.'}
            </DialogDescription>
          </DialogHeader>

          {openDoc === 'privacy' ? (
            <div className="flex flex-col gap-3 text-sm text-foreground">
              <p>
                No modo local, suas preferências de perfil, concursos, registros de estudo e
                aparência ficam armazenados apenas no banco interno deste navegador.
              </p>
              <p>
                Arquivos exportados em JSON ou CSV são gerados sob sua solicitação direta e nunca
                incluem chaves, tokens, senhas ou códigos de recuperação.
              </p>
              <p>
                Você pode apagar definitivamente todos os dados locais a qualquer momento pela
                tela de exclusão em Configurações.
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-3 text-sm text-foreground">
              <p>
                O Guará é uma ferramenta de organização e acompanhamento de estudos para concursos
                públicos.
              </p>
              <p>
                Você é responsável por manter cópias de segurança dos seus registros locais antes
                de limpar o navegador ou trocar de equipamento.
              </p>
              <p>
                Os recursos locais funcionam sem necessidade de criar conta ou enviar seus dados
                pessoais para servidores externos.
              </p>
            </div>
          )}

          <DialogFooter>
            <DialogClose className={cn(buttonVariants({ variant: 'default', size: 'sm' }))}>
              Fechar
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default SystemAboutSettingsPage;
