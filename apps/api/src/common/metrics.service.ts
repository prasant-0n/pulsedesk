import { Injectable } from '@nestjs/common';
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';

@Injectable()
export class MetricsService {
  readonly registry = new Registry();
  readonly authRefreshReuseDetectedTotal: Counter<string>;
  readonly httpRequestsTotal: Counter<string>;
  readonly httpRequestDurationSeconds: Histogram<string>;
  readonly wsActiveConnections: Gauge<string>;

  constructor() {
    collectDefaultMetrics({ register: this.registry, prefix: 'pulsedesk_' });

    this.authRefreshReuseDetectedTotal = new Counter({
      name: 'pulsedesk_auth_refresh_reuse_detected_total',
      help: 'Count of detected refresh token reuse incidents',
      registers: [this.registry],
    });

    this.httpRequestsTotal = new Counter({
      name: 'pulsedesk_http_requests_total',
      help: 'Total HTTP requests processed',
      labelNames: ['method', 'route', 'status'],
      registers: [this.registry],
    });

    this.httpRequestDurationSeconds = new Histogram({
      name: 'pulsedesk_http_request_duration_seconds',
      help: 'HTTP request duration in seconds',
      labelNames: ['method', 'route', 'status'],
      buckets: [0.005, 0.015, 0.05, 0.1, 0.2, 0.5, 1, 2.5],
      registers: [this.registry],
    });

    this.wsActiveConnections = new Gauge({
      name: 'pulsedesk_ws_active_connections',
      help: 'Active Socket.io WebSocket connections',
      registers: [this.registry],
    });
  }
}
