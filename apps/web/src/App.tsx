import { useEffect, useState } from 'react';
import { BookOpen, CheckCircle2, Moon, Sun } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  GuaraLogo,
  GuaraMascot,
  Input,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  ToggleGroup,
  ToggleGroupItem,
  type GuaraMascotState,
} from '@guara/design-system';

type ThemeMode = 'light' | 'dark';

interface MascotShowcaseItem {
  readonly state: GuaraMascotState;
  readonly title: string;
  readonly caption: string;
  readonly alt: string;
}

const MASCOTS: readonly MascotShowcaseItem[] = [
  {
    state: 'welcome',
    title: 'Boas-vindas',
    caption: 'Entrada tranquila para começar o dia de estudo.',
    alt: 'Lobo-guará em pé, postura serena de boas-vindas.',
  },
  {
    state: 'focus',
    title: 'Foco',
    caption: 'Atenção limpa durante questões e revisões.',
    alt: 'Lobo-guará em alerta geométrico durante sessão de foco.',
  },
  {
    state: 'celebration',
    title: 'Conquista',
    caption: 'Fechamento de meta diária ou bloco concluído.',
    alt: 'Lobo-guará ereto celebrando uma meta concluída.',
  },
  {
    state: 'empty',
    title: 'Sem pendências',
    caption: 'Fila zerada e pausa pronta para o próximo ciclo.',
    alt: 'Lobo-guará em repouso indicando ausência de pendências.',
  },
];

export function App() {
  const [theme, setTheme] = useState<ThemeMode>('light');
  const [goal, setGoal] = useState('30');

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const parsedGoal = Number(goal);
  const isGoalInvalid = goal.trim() === '' || Number.isNaN(parsedGoal) || parsedGoal <= 0;

  return (
    <main className="guara-page flex flex-col gap-8">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-5">
        <GuaraLogo size="lg" />

        <div className="flex items-center gap-3">
          <Badge variant="success">
            <CheckCircle2 data-icon="inline-start" className="size-3.5" />
            Aprovado AA
          </Badge>

          <ToggleGroup
            aria-label="Alternar tema"
            value={[theme]}
            onValueChange={(next) => {
              const selected = next[0];
              if (selected === 'light' || selected === 'dark') {
                setTheme(selected);
              }
            }}
          >
            <ToggleGroupItem value="light">
              <Sun className="size-4" />
              Claro
            </ToggleGroupItem>
            <ToggleGroupItem value="dark">
              <Moon className="size-4" />
              Escuro
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
      </header>

      <section className="guara-surface-ink guara-hero-surface grid grid-cols-1 items-center gap-6 md:grid-cols-[minmax(0,1fr)_auto]">
        <div className="flex flex-col gap-3">
          <h1 className="font-display text-3xl font-bold leading-tight tracking-tight text-ink-foreground">
            Cerrado Mineral pronto para longas sessões de leitura
          </h1>
          <p className="prose-measure text-base text-ink-muted">
            Superfícies minerais quentes, acento único em Cobre-Guará e tipografia
            auto-hospedada para manter o foco sem ruído visual.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Dialog>
              <DialogTrigger render={<Button variant="default" />}>
                <BookOpen data-icon="inline-start" className="size-4" />
                Abrir resumo visual
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Resumo da fundação visual</DialogTitle>
                  <DialogDescription>
                    Base pronta em temas claro e escuro com contraste AA e foco visível por teclado.
                  </DialogDescription>
                </DialogHeader>
                <p className="text-sm text-foreground">
                  As fontes locais garantem nitidez imediata sem carregamento externo.
                </p>
                <DialogFooter>
                  <DialogClose render={<Button variant="outline" />}>
                    Fechar resumo
                  </DialogClose>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            <Sheet>
              <SheetTrigger render={<Button variant="outline" />}>
                Abrir painel lateral
              </SheetTrigger>
              <SheetContent>
                <SheetHeader>
                  <SheetTitle>Anotações de leitura</SheetTitle>
                  <SheetDescription>
                    Painel lateral acessível com rolagem contida.
                  </SheetDescription>
                </SheetHeader>
                <p className="text-sm text-muted-foreground">
                  Use este painel para exibir comentários, resumos curtos ou referências de estudo
                  sem perder o lugar na tela principal.
                </p>
              </SheetContent>
            </Sheet>
          </div>
        </div>

        <GuaraMascot
          state="welcome"
          alt="Lobo-guará sereno representando o início dos estudos no Guará."
          size="lg"
        />
      </section>

      <section aria-labelledby="mascots-heading" className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h2 id="mascots-heading" className="font-display text-2xl font-bold tracking-tight">
            Estados do mascote Guará
          </h2>
          <p className="text-sm text-muted-foreground">
            Quatro ilustrações geométricas desenhadas para fundos claros e escuros.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {MASCOTS.map((item) => (
            <Card key={item.state}>
              <CardHeader>
                <CardTitle>{item.title}</CardTitle>
                <CardDescription>{item.caption}</CardDescription>
              </CardHeader>
              <CardContent className="items-center">
                <GuaraMascot state={item.state} alt={item.alt} size="md" />
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Tipografia e números tabulares</CardTitle>
            <CardDescription>
              Títulos em Bricolage Grotesque, leitura em IBM Plex Sans e métricas em JetBrains Mono.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p className="prose-measure text-base leading-relaxed text-foreground">
              Enunciados extensos mantêm largura confortável de leitura para reduzir a fadiga
              durante revisões e provas completas.
            </p>
            <div className="flex flex-wrap items-baseline gap-6 rounded-md border border-border bg-secondary p-4">
              <div className="flex flex-col gap-1">
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Cronômetro
                </span>
                <span className="font-mono text-3xl font-bold text-foreground">
                  01:24:08
                </span>
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Questões hoje
                </span>
                <span className="font-mono text-3xl font-bold text-foreground">
                  30 / 45
                </span>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Badge variant="default">Cobre-Guará</Badge>
              <Badge variant="secondary">Mineral</Badge>
              <Badge variant="outline">Contorno</Badge>
              <Badge variant="success">Acerto</Badge>
              <Badge variant="warning">Atenção</Badge>
              <Badge variant="danger">Erro</Badge>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Controles base de formulário</CardTitle>
            <CardDescription>
              Foco visível por teclado e validação semântica acessível.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <Field invalid={isGoalInvalid}>
                <FieldLabel htmlFor="daily-goal">Meta diária de questões</FieldLabel>
                <Input
                  id="daily-goal"
                  type="number"
                  value={goal}
                  aria-invalid={isGoalInvalid ? 'true' : undefined}
                  onChange={(event) => setGoal(event.target.value)}
                />
                <FieldDescription>
                  {isGoalInvalid
                    ? 'Informe um número inteiro maior que zero.'
                    : 'Use esta meta para equilibrar teoria, prática e revisões.'}
                </FieldDescription>
              </Field>
            </FieldGroup>
          </CardContent>
          <CardFooter>
            <Button variant="ghost" onClick={() => setGoal('30')}>
              Restaurar meta
            </Button>
            <Button variant="outline" disabled={isGoalInvalid}>
              Salvar preferência
            </Button>
          </CardFooter>
        </Card>
      </section>
    </main>
  );
}
