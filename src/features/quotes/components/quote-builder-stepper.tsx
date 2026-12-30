import { flowStepLabels, Step, steps } from "./quote-builder-shared";

export interface QuoteBuilderProgressProps {
  current: Step;
  onChange?: (step: Step) => void;
  /** Highest step already visited: the user can jump back and forth up to it. */
  furthestIndex: number;
  /** Desktop row: one line under each step name, for example "Mónica Granados · ECO 42". */
  summaries: Record<Step, string>;
  /** Desktop row: a complete step shows a green ✓ instead of its number. */
  completed: Record<Step, boolean>;
}

/**
 * Quote flow steps: one bar per step on phone; from 1024px a row of four steps with a dot,
 * the name and a one-line summary. Visited steps stay tappable (shortcuts both ways).
 */
export function QuoteBuilderProgress({ current, onChange, furthestIndex, summaries, completed }: QuoteBuilderProgressProps) {
  const currentIndex = steps.indexOf(current);

  return (
    <nav aria-label="Pasos de cotización">
      <ol className="grid grid-cols-4 gap-2">
        {steps.map((step, index) => {
          const isActive = step === current;
          const isReached = index <= Math.max(currentIndex, furthestIndex);
          const isDone = completed[step];

          return (
            <li key={step} className="min-w-0">
              <button
                type="button"
                onClick={() => isReached && onChange?.(step)}
                disabled={!isReached}
                aria-current={isActive ? "step" : undefined}
                aria-label={`Paso ${index + 1}: ${flowStepLabels[step]}`}
                className={`relative flex w-full flex-col gap-1.5 rounded-[var(--radius-sm)] py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-focus-ring)] disabled:cursor-not-allowed lg:flex-row lg:items-center lg:gap-3 lg:px-3 lg:py-2 ${isActive ? "lg:bg-[var(--color-tonal-bg)]" : ""}`}
              >
                <span
                  aria-hidden="true"
                  className={`block h-1.5 w-full rounded-full transition-colors lg:hidden ${index <= currentIndex ? "bg-[var(--color-primary)]" : isReached ? "bg-[var(--color-primary)]/40" : "bg-[var(--color-border-light)]"}`}
                />
                <span
                  aria-hidden="true"
                  className={`hidden size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums lg:flex ${isDone
                    ? "bg-[var(--color-status-success)] text-white"
                    : isReached
                      ? "bg-[var(--color-primary)] text-white"
                      : "bg-[var(--color-bg-soft)] text-[var(--color-text-muted)]"
                    }`}
                >
                  {isDone ? "✓" : index + 1}
                </span>
                <span className="hidden min-w-0 sm:flex sm:flex-col lg:flex-1">
                  <span
                    className={`truncate text-xs font-medium sm:block lg:text-sm ${isActive ? "text-[var(--color-text-main)]" : "text-[var(--color-text-muted)]"}`}
                  >
                    {flowStepLabels[step]}
                  </span>
                  <span className="hidden truncate text-xs text-[var(--color-text-muted)] lg:block">{summaries[step]}</span>
                </span>
                {isActive ? (
                  <span aria-hidden="true" className="absolute inset-x-0 bottom-0 hidden h-[3px] bg-[var(--color-primary)] lg:block" />
                ) : null}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
