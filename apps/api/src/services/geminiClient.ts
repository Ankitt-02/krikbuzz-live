import {
  GoogleGenerativeAI,
  GoogleGenerativeAIFetchError,
  GoogleGenerativeAIResponseError,
  type GenerationConfig,
} from '@google/generative-ai';
import { getEnv } from '../config/env';

export type GeminiOperation = 'commentary' | 'moderation' | 'ask' | 'summary';

export type GeminiErrorCode =
  | 'MISSING_API_KEY'
  | 'AUTH_FAILURE'
  | 'RATE_LIMITED'
  | 'PROVIDER_UNAVAILABLE'
  | 'TIMEOUT'
  | 'CANCELLED'
  | 'INVALID_RESPONSE'
  | 'CIRCUIT_OPEN';

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface GeminiOperationConfig {
  timeoutMs: number;
  maxOutputTokens: number;
  responseMimeType: 'text/plain' | 'application/json';
  temperature: number;
}

export const GEMINI_OPERATION_CONFIG: Record<GeminiOperation, GeminiOperationConfig> = {
  commentary: {
    timeoutMs: 6000,
    maxOutputTokens: 80,
    responseMimeType: 'text/plain',
    temperature: 0.7,
  },
  moderation: {
    timeoutMs: 5000,
    maxOutputTokens: 120,
    responseMimeType: 'application/json',
    temperature: 0,
  },
  ask: {
    timeoutMs: 6000,
    maxOutputTokens: 160,
    responseMimeType: 'text/plain',
    temperature: 0.2,
  },
  summary: {
    timeoutMs: 6000,
    maxOutputTokens: 260,
    responseMimeType: 'application/json',
    temperature: 0.4,
  },
};

export interface GeminiTransportRequest {
  apiKey: string;
  model: string;
  prompt: string;
  generationConfig: Pick<
    GenerationConfig,
    'maxOutputTokens' | 'responseMimeType' | 'temperature'
  >;
  signal: AbortSignal;
}

export type GeminiTransport = (req: GeminiTransportRequest) => Promise<string>;

export interface GeminiRequestOptions {
  operation: GeminiOperation;
  prompt: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxOutputTokens?: number;
  temperature?: number;
}

export interface GeminiCircuitSnapshot {
  state: CircuitState;
  consecutiveFailures: number;
  openedAt: number | null;
  halfOpenProbeInFlight: boolean;
  lastErrorCode: GeminiErrorCode | null;
}

export interface GeminiLogEntry {
  event:
    | 'gemini_request_failed'
    | 'gemini_circuit_opened'
    | 'gemini_circuit_half_open'
    | 'gemini_circuit_recovered';
  operation: GeminiOperation;
  code?: GeminiErrorCode;
  status?: number;
  durationMs?: number;
  circuitState: CircuitState;
  consecutiveFailures: number;
  message?: string;
}

export class GeminiClientError extends Error {
  readonly code: GeminiErrorCode;
  readonly operation: GeminiOperation;
  readonly status?: number;
  readonly retryable: boolean;
  readonly durationMs?: number;

  constructor(params: {
    code: GeminiErrorCode;
    operation: GeminiOperation;
    message: string;
    status?: number;
    retryable?: boolean;
    durationMs?: number;
    cause?: unknown;
  }) {
    super(params.message, params.cause !== undefined ? { cause: params.cause } : undefined);
    this.name = 'GeminiClientError';
    this.code = params.code;
    this.operation = params.operation;
    this.status = params.status;
    this.retryable =
      params.retryable ??
      (params.code === 'RATE_LIMITED' ||
        params.code === 'PROVIDER_UNAVAILABLE' ||
        params.code === 'TIMEOUT');
    this.durationMs = params.durationMs;
  }
}

export function sanitizeGeminiMessage(raw: string): string {
  return raw
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

function defaultLogger(entry: GeminiLogEntry): void {
  if (entry.event === 'gemini_circuit_recovered') {
    console.info('[gemini]', JSON.stringify(entry));
    return;
  }
  console.warn('[gemini]', JSON.stringify(entry));
}

function extractHttpStatus(err: unknown): number | undefined {
  if (err instanceof GoogleGenerativeAIFetchError && typeof err.status === 'number') {
    return err.status;
  }
  if (err && typeof err === 'object' && 'status' in err) {
    const status = (err as { status?: unknown }).status;
    if (typeof status === 'number' && Number.isInteger(status)) {
      return status;
    }
  }
  return undefined;
}

function classifyProviderError(
  err: unknown,
  operation: GeminiOperation,
  durationMs: number,
  timedOut: boolean,
  callerAborted: boolean
): GeminiClientError {
  if (err instanceof GeminiClientError) {
    return err;
  }
  if (callerAborted) {
    return new GeminiClientError({
      code: 'CANCELLED',
      operation,
      message: `${operation} request cancelled by caller`,
      retryable: false,
      durationMs,
      cause: err,
    });
  }
  if (timedOut) {
    return new GeminiClientError({
      code: 'TIMEOUT',
      operation,
      message: `${operation} request timed out`,
      retryable: true,
      durationMs,
      cause: err,
    });
  }

  const status = extractHttpStatus(err);
  const rawMessage = err instanceof Error ? err.message : String(err);
  const safeMessage = sanitizeGeminiMessage(rawMessage);

  if (
    status === 401 ||
    status === 403 ||
    /api[_ ]?key[_ ]?invalid|invalid api key|permission[_ ]denied/i.test(rawMessage)
  ) {
    return new GeminiClientError({
      code: 'AUTH_FAILURE',
      operation,
      status,
      message: safeMessage || 'Gemini authentication failed',
      retryable: false,
      durationMs,
      cause: err,
    });
  }

  if (status === 429 || /quota|rate[- ]?limit|too many requests/i.test(rawMessage)) {
    return new GeminiClientError({
      code: 'RATE_LIMITED',
      operation,
      status: status ?? 429,
      message: safeMessage || 'Gemini rate limit exceeded',
      retryable: true,
      durationMs,
      cause: err,
    });
  }

  if (err instanceof GoogleGenerativeAIResponseError) {
    return new GeminiClientError({
      code: 'INVALID_RESPONSE',
      operation,
      message: safeMessage || 'Gemini returned an invalid response',
      retryable: false,
      durationMs,
      cause: err,
    });
  }

  if (
    (status !== undefined && status >= 500) ||
    err instanceof TypeError ||
    /fetch failed|econnreset|enotfound|etimedout|socket hang up|network/i.test(rawMessage)
  ) {
    return new GeminiClientError({
      code: 'PROVIDER_UNAVAILABLE',
      operation,
      status,
      message: safeMessage || 'Gemini provider unavailable',
      retryable: true,
      durationMs,
      cause: err,
    });
  }

  if (err instanceof Error && err.name === 'AbortError') {
    return new GeminiClientError({
      code: 'CANCELLED',
      operation,
      message: `${operation} request aborted`,
      retryable: false,
      durationMs,
      cause: err,
    });
  }

  return new GeminiClientError({
    code: 'PROVIDER_UNAVAILABLE',
    operation,
    status,
    message: safeMessage || 'Gemini request failed',
    retryable: true,
    durationMs,
    cause: err,
  });
}

function shouldTripCircuit(code: GeminiErrorCode): boolean {
  return (
    code === 'RATE_LIMITED' ||
    code === 'PROVIDER_UNAVAILABLE' ||
    code === 'TIMEOUT' ||
    code === 'INVALID_RESPONSE' ||
    code === 'AUTH_FAILURE'
  );
}

export class GeminiCircuitBreaker {
  private state: CircuitState = 'CLOSED';
  private consecutiveFailures = 0;
  private openedAt: number | null = null;
  private halfOpenProbeInFlight = false;
  private lastErrorCode: GeminiErrorCode | null = null;

  constructor(
    private readonly failureThreshold: number,
    private readonly cooldownMs: number,
    private readonly now: () => number
  ) {}

  acquirePermission(): { allowed: true; isProbe: boolean; transitionedToHalfOpen: boolean } | { allowed: false } {
    if (this.state === 'CLOSED') {
      return { allowed: true, isProbe: false, transitionedToHalfOpen: false };
    }

    if (this.state === 'OPEN') {
      if (this.openedAt !== null && this.now() - this.openedAt >= this.cooldownMs) {
        this.state = 'HALF_OPEN';
        this.halfOpenProbeInFlight = true;
        return { allowed: true, isProbe: true, transitionedToHalfOpen: true };
      }
      return { allowed: false };
    }

    // HALF_OPEN: allow only one controlled recovery probe at a time
    if (this.halfOpenProbeInFlight) {
      return { allowed: false };
    }
    this.halfOpenProbeInFlight = true;
    return { allowed: true, isProbe: true, transitionedToHalfOpen: false };
  }

  recordSuccess(isProbe: boolean): { recovered: boolean } {
    if (this.state === 'OPEN' && !isProbe) {
      return { recovered: false };
    }
    const wasOpen = this.state !== 'CLOSED';
    this.state = 'CLOSED';
    this.consecutiveFailures = 0;
    this.openedAt = null;
    this.halfOpenProbeInFlight = false;
    this.lastErrorCode = null;
    return { recovered: wasOpen };
  }

  recordFailure(code: GeminiErrorCode, isProbe: boolean): { opened: boolean } {
    if (!shouldTripCircuit(code)) {
      if (isProbe && this.state === 'HALF_OPEN') {
        // Cancelled probe shouldn't leave the breaker permanently wedged
        this.halfOpenProbeInFlight = false;
      }
      return { opened: false };
    }

    if (this.state === 'HALF_OPEN' && isProbe) {
      this.state = 'OPEN';
      this.openedAt = this.now();
      this.halfOpenProbeInFlight = false;
      this.lastErrorCode = code;
      this.consecutiveFailures += 1;
      return { opened: true };
    }

    if (this.state === 'OPEN') {
      // Do not extend cooldown from stale pre-outage requests
      return { opened: false };
    }

    this.consecutiveFailures += 1;
    this.lastErrorCode = code;
    if (this.consecutiveFailures >= this.failureThreshold) {
      this.state = 'OPEN';
      this.openedAt = this.now();
      return { opened: true };
    }
    return { opened: false };
  }

  snapshot(): GeminiCircuitSnapshot {
    return {
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      openedAt: this.openedAt,
      halfOpenProbeInFlight: this.halfOpenProbeInFlight,
      lastErrorCode: this.lastErrorCode,
    };
  }

  reset(): void {
    this.state = 'CLOSED';
    this.consecutiveFailures = 0;
    this.openedAt = null;
    this.halfOpenProbeInFlight = false;
    this.lastErrorCode = null;
  }
}

let cachedSdk: { apiKey: string; genAI: GoogleGenerativeAI } | null = null;

async function defaultSdkTransport(req: GeminiTransportRequest): Promise<string> {
  if (!cachedSdk || cachedSdk.apiKey !== req.apiKey) {
    cachedSdk = {
      apiKey: req.apiKey,
      genAI: new GoogleGenerativeAI(req.apiKey),
    };
  }
  const model = cachedSdk.genAI.getGenerativeModel({ model: req.model });
  // Pass only our AbortSignal (not SDK timeout) because @google/generative-ai@0.21.0
  // never calls clearTimeout on its internal timeout timer.
  const result = await model.generateContent(
    {
      contents: [{ role: 'user', parts: [{ text: req.prompt }] }],
      generationConfig: req.generationConfig,
    },
    { signal: req.signal }
  );
  return result.response.text();
}

export interface GeminiClientOptions {
  transport?: GeminiTransport;
  getConfig?: () => { apiKey?: string; model: string };
  failureThreshold?: number;
  cooldownMs?: number;
  now?: () => number;
  logger?: (entry: GeminiLogEntry) => void;
  operationConfig?: Partial<Record<GeminiOperation, Partial<GeminiOperationConfig>>>;
}

export interface GeminiClient {
  generateText(req: GeminiRequestOptions): Promise<string>;
  generateJson<T>(
    req: GeminiRequestOptions,
    validate: (parsed: unknown) => T | null
  ): Promise<T>;
  getCircuitState(): GeminiCircuitSnapshot;
  resetCircuit(): void;
}

function defaultGetConfig(): { apiKey?: string; model: string } {
  const env = getEnv();
  return {
    apiKey: env.GEMINI_API_KEY,
    model: env.GEMINI_MODEL,
  };
}

function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

export function createGeminiClient(options: GeminiClientOptions = {}): GeminiClient {
  const transport = options.transport ?? defaultSdkTransport;
  const getConfig = options.getConfig ?? defaultGetConfig;
  const now = options.now ?? Date.now;
  const logger = options.logger ?? defaultLogger;
  const breaker = new GeminiCircuitBreaker(
    options.failureThreshold ?? 3,
    options.cooldownMs ?? 30_000,
    now
  );

  const resolveOpConfig = (req: GeminiRequestOptions): GeminiOperationConfig => {
    const base = GEMINI_OPERATION_CONFIG[req.operation];
    const override = options.operationConfig?.[req.operation];
    return {
      timeoutMs: req.timeoutMs ?? override?.timeoutMs ?? base.timeoutMs,
      maxOutputTokens: req.maxOutputTokens ?? override?.maxOutputTokens ?? base.maxOutputTokens,
      responseMimeType: override?.responseMimeType ?? base.responseMimeType,
      temperature: req.temperature ?? override?.temperature ?? base.temperature,
    };
  };

  async function executeRaw(req: GeminiRequestOptions): Promise<{
    rawText: string;
    isProbe: boolean;
    durationMs: number;
  }> {
    const config = getConfig();
    const apiKey = config.apiKey?.trim();
    if (!apiKey) {
      throw new GeminiClientError({
        code: 'MISSING_API_KEY',
        operation: req.operation,
        message: 'GEMINI_API_KEY is not configured',
        retryable: false,
      });
    }

    if (req.signal?.aborted) {
      throw new GeminiClientError({
        code: 'CANCELLED',
        operation: req.operation,
        message: `${req.operation} request cancelled before start`,
        retryable: false,
      });
    }

    const permission = breaker.acquirePermission();
    if (!permission.allowed) {
      const snap = breaker.snapshot();
      const err = new GeminiClientError({
        code: 'CIRCUIT_OPEN',
        operation: req.operation,
        message: `Gemini circuit is ${snap.state.toLowerCase()}; skipping ${req.operation}`,
        retryable: true,
      });
      logger({
        event: 'gemini_request_failed',
        operation: req.operation,
        code: err.code,
        circuitState: snap.state,
        consecutiveFailures: snap.consecutiveFailures,
        message: err.message,
      });
      throw err;
    }

    if (permission.transitionedToHalfOpen) {
      const snap = breaker.snapshot();
      logger({
        event: 'gemini_circuit_half_open',
        operation: req.operation,
        circuitState: snap.state,
        consecutiveFailures: snap.consecutiveFailures,
      });
    }

    const opConfig = resolveOpConfig(req);
    const startedAt = now();
    const controller = new AbortController();
    let timedOut = false;
    let callerAborted = false;
    let timer: NodeJS.Timeout | undefined;
    let rejectAbort: ((reason: Error) => void) | undefined;

    const abortPromise = new Promise<never>((_, reject) => {
      rejectAbort = reject;
    });

    const onCallerAbort = () => {
      callerAborted = true;
      controller.abort();
      rejectAbort?.(
        new GeminiClientError({
          code: 'CANCELLED',
          operation: req.operation,
          message: `${req.operation} request cancelled by caller`,
          retryable: false,
          durationMs: now() - startedAt,
        })
      );
    };

    if (req.signal) {
      req.signal.addEventListener('abort', onCallerAbort, { once: true });
    }

    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
      rejectAbort?.(
        new GeminiClientError({
          code: 'TIMEOUT',
          operation: req.operation,
          message: `${req.operation} request timed out after ${opConfig.timeoutMs}ms`,
          retryable: true,
          durationMs: now() - startedAt,
        })
      );
    }, opConfig.timeoutMs);

    const transportPromise = transport({
      apiKey,
      model: config.model,
      prompt: req.prompt,
      generationConfig: {
        maxOutputTokens: opConfig.maxOutputTokens,
        responseMimeType: opConfig.responseMimeType,
        temperature: opConfig.temperature,
      },
      signal: controller.signal,
    });
    // Prevent unhandled rejection if timeout/cancel wins the race before transport settles
    transportPromise.catch(() => {});

    try {
      const rawText = await Promise.race([transportPromise, abortPromise]);
      return { rawText, isProbe: permission.isProbe, durationMs: now() - startedAt };
    } catch (err) {
      const durationMs = now() - startedAt;
      const classified = classifyProviderError(
        err,
        req.operation,
        durationMs,
        timedOut,
        callerAborted
      );
      const { opened } = breaker.recordFailure(classified.code, permission.isProbe);
      const snap = breaker.snapshot();
      logger({
        event: opened ? 'gemini_circuit_opened' : 'gemini_request_failed',
        operation: req.operation,
        code: classified.code,
        status: classified.status,
        durationMs,
        circuitState: snap.state,
        consecutiveFailures: snap.consecutiveFailures,
        message: sanitizeGeminiMessage(classified.message),
      });
      throw classified;
    } finally {
      if (timer) clearTimeout(timer);
      if (req.signal) {
        req.signal.removeEventListener('abort', onCallerAbort);
      }
    }
  }

  function recordValidatedSuccess(operation: GeminiOperation, isProbe: boolean, durationMs: number): void {
    const { recovered } = breaker.recordSuccess(isProbe);
    if (recovered) {
      const snap = breaker.snapshot();
      logger({
        event: 'gemini_circuit_recovered',
        operation,
        durationMs,
        circuitState: snap.state,
        consecutiveFailures: snap.consecutiveFailures,
      });
    }
  }

  function recordValidationFailure(
    operation: GeminiOperation,
    isProbe: boolean,
    durationMs: number,
    message: string,
    cause?: unknown
  ): GeminiClientError {
    const err = new GeminiClientError({
      code: 'INVALID_RESPONSE',
      operation,
      message: sanitizeGeminiMessage(message),
      retryable: false,
      durationMs,
      cause,
    });
    const { opened } = breaker.recordFailure(err.code, isProbe);
    const snap = breaker.snapshot();
    logger({
      event: opened ? 'gemini_circuit_opened' : 'gemini_request_failed',
      operation,
      code: err.code,
      durationMs,
      circuitState: snap.state,
      consecutiveFailures: snap.consecutiveFailures,
      message: err.message,
    });
    return err;
  }

  return {
    async generateText(req: GeminiRequestOptions): Promise<string> {
      const { rawText, isProbe, durationMs } = await executeRaw(req);
      const text = typeof rawText === 'string' ? rawText.replace(/\s+/g, ' ').trim() : '';
      if (!text) {
        throw recordValidationFailure(
          req.operation,
          isProbe,
          durationMs,
          'Gemini returned an empty text response'
        );
      }
      recordValidatedSuccess(req.operation, isProbe, durationMs);
      return text;
    },

    async generateJson<T>(
      req: GeminiRequestOptions,
      validate: (parsed: unknown) => T | null
    ): Promise<T> {
      const { rawText, isProbe, durationMs } = await executeRaw(req);
      const jsonText = typeof rawText === 'string' ? extractJsonText(rawText) : '';
      if (!jsonText) {
        throw recordValidationFailure(
          req.operation,
          isProbe,
          durationMs,
          'Gemini returned an empty JSON response'
        );
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(jsonText);
      } catch (parseErr) {
        throw recordValidationFailure(
          req.operation,
          isProbe,
          durationMs,
          'Gemini returned malformed JSON',
          parseErr
        );
      }
      const validated = validate(parsed);
      if (validated === null) {
        throw recordValidationFailure(
          req.operation,
          isProbe,
          durationMs,
          'Gemini JSON response failed schema validation'
        );
      }
      recordValidatedSuccess(req.operation, isProbe, durationMs);
      return validated;
    },

    getCircuitState(): GeminiCircuitSnapshot {
      return breaker.snapshot();
    },

    resetCircuit(): void {
      breaker.reset();
    },
  };
}

export const geminiClient: GeminiClient = createGeminiClient();
