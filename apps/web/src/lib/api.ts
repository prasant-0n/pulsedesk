'use client';

export const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
export const WS_BASE = process.env.NEXT_PUBLIC_WS_URL ?? API_BASE;

export interface PulseSession {
  accessToken: string;
  expiresAt: number;
  user: {
    id: string;
    email: string;
    fullName: string;
    role: string;
  };
  tenant: {
    id: string;
    slug: string;
    name: string;
  };
}

export interface ApiErrorPayload {
  status: number;
  code: string;
  title: string;
  detail: string;
  correlationId?: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly title: string;
  readonly detail: string;
  readonly correlationId?: string;

  constructor(payload: ApiErrorPayload) {
    super(payload.detail || payload.title);
    this.status = payload.status;
    this.code = payload.code;
    this.title = payload.title;
    this.detail = payload.detail;
    this.correlationId = payload.correlationId;
  }
}

const SESSION_KEY = 'pulsedesk_session_v1';

export function getSession(): PulseSession | null {
  if (typeof window === 'undefined') return null;
  const raw = window.sessionStorage.getItem(SESSION_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as PulseSession;
  } catch {
    return null;
  }
}

export function saveSession(session: PulseSession): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function clearSession(): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.removeItem(SESSION_KEY);
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { token?: string } = {},
): Promise<T> {
  const session = getSession();
  const token = options.token ?? session?.accessToken;
  const headers = new Headers(options.headers);
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (res.status === 204) {
    return undefined as T;
  }

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError({
      status: res.status,
      code: String(data.code ?? `HTTP_${res.status}`),
      title: String(data.title ?? 'Request Failed'),
      detail: String(data.detail ?? data.message ?? `HTTP ${res.status}`),
      correlationId: typeof data.correlationId === 'string' ? data.correlationId : undefined,
    });
  }

  return data as T;
}

export async function startDemoSession(): Promise<PulseSession> {
  const data = await apiFetch<{
    accessToken: string;
    expiresInSec: number;
    tenant: { id: string; slug: string; name: string };
    user: { id: string; email: string; fullName: string; role: string };
  }>('/api/v1/auth/demo-login', { method: 'POST' });

  const session: PulseSession = {
    accessToken: data.accessToken,
    expiresAt: Date.now() + data.expiresInSec * 1000,
    tenant: data.tenant,
    user: data.user,
  };
  saveSession(session);
  return session;
}

export async function loginWithPassword(input: {
  email: string;
  password: string;
  tenantSlug?: string;
}): Promise<PulseSession> {
  const data = await apiFetch<{
    accessToken: string;
    expiresInSec: number;
    tenant: { id: string; slug: string; name: string };
    user: { id: string; email: string; fullName: string; role: string };
  }>('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify(input),
  });

  const session: PulseSession = {
    accessToken: data.accessToken,
    expiresAt: Date.now() + data.expiresInSec * 1000,
    tenant: data.tenant,
    user: data.user,
  };
  saveSession(session);
  return session;
}

export interface SseEventHandlers {
  onStage?: (data: { stage: string; timestamp: string }) => void;
  onRetrieval?: (data: {
    chunks: Array<{ chunkId: string; docId: string; title: string; rrfScore: number }>;
  }) => void;
  onToken?: (data: { delta: string }) => void;
  onResult?: (data: {
    decision: Record<string, unknown>;
    effectiveConfidence: number;
    status: string;
    usage: { model: string; latencyMs: number };
  }) => void;
  onEscalated?: (data: {
    escalationReason: string;
    effectiveConfidence: number;
    assignedQueue: string;
  }) => void;
  onDone?: () => void;
  onError?: (err: string) => void;
}

export async function streamAiTriage(
  tenantId: string,
  ticketId: string,
  handlers: SseEventHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const session = getSession();
  const res = await fetch(
    `${API_BASE}/api/v1/tenants/${tenantId}/tickets/${ticketId}/ai-triage/stream`,
    {
      method: 'POST',
      headers: session?.accessToken ? { Authorization: `Bearer ${session.accessToken}` } : {},
      signal,
    },
  );

  if (!res.ok || !res.body) {
    throw new Error(`AI stream failed (HTTP ${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const frames = buffer.split('\n\n');
    buffer = frames.pop() ?? '';

    for (const frame of frames) {
      const lines = frame.split('\n');
      let eventName = 'message';
      let dataLine = '';
      for (const line of lines) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLine += line.slice(5).trim();
        }
      }
      if (!dataLine) continue;
      const parsed = JSON.parse(dataLine);

      switch (eventName) {
        case 'stage':
          handlers.onStage?.(parsed);
          break;
        case 'retrieval':
          handlers.onRetrieval?.(parsed);
          break;
        case 'token':
          handlers.onToken?.(parsed);
          break;
        case 'structured_result':
          handlers.onResult?.(parsed);
          break;
        case 'escalated':
          handlers.onEscalated?.(parsed);
          break;
        case 'error':
          handlers.onError?.(parsed.message ?? 'Stream error');
          break;
        case 'done':
          handlers.onDone?.();
          break;
      }
    }
  }
}
