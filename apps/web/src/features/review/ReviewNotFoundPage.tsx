import { Link } from '@tanstack/react-router';
import { GuaraMascot, buttonVariants, cn } from '@guara/design-system';

export function ReviewNotFoundPage() {
  return (
    <div
      data-testid="review-not-found"
      className="guara-page flex flex-col items-center justify-center gap-4 py-12 text-center"
    >
      <GuaraMascot
        state="empty"
        size="md"
        alt="Lobo-guará indicando página de revisão não encontrada."
      />
      <h1 className="font-display text-2xl font-bold text-foreground">
        Página de revisão não encontrada
      </h1>
      <p className="prose-measure text-sm text-muted-foreground">
        Este endereço de revisão não existe ou foi movido.
      </p>
      <Link
        to="/revisar"
        className={cn(buttonVariants({ variant: 'default', size: 'md' }))}
      >
        Voltar para Revisar
      </Link>
    </div>
  );
}

export default ReviewNotFoundPage;
