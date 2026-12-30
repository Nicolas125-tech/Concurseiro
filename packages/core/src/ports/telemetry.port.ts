export type TelemetryAttributes = Readonly<Record<string, string | number | boolean>>;

export interface TelemetrySpan {
  end(attributes?: TelemetryAttributes): void;
  recordException(error: unknown): void;
}

export interface TelemetryPort {
  recordEvent(name: string, attributes?: TelemetryAttributes): void;
  recordMetric(name: string, value: number, unit?: string, attributes?: TelemetryAttributes): void;
  startSpan(name: string, attributes?: TelemetryAttributes): TelemetrySpan;
}
