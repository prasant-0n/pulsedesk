import { Inject } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  type OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { type PrismaClient, withTenantTransaction } from '@pulsedesk/db';
import { REDIS_KEYS, type Role, SOCKET_ROOMS } from '@pulsedesk/shared';
import type { Redis } from 'ioredis';
import type { Server, Socket } from 'socket.io';
import { MetricsService } from '../../common/metrics.service.js';
import { PRISMA_TOKEN, REDIS_TOKEN } from '../../infra/infra.module.js';
import { JwksService } from '../auth/jwks.service.js';

interface SocketPrincipalData {
  userId: string;
  tenantId: string;
  role: Role;
  sid: string;
}

@WebSocketGateway({ namespace: '/' })
export class RealtimeGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  constructor(
    @Inject(JwksService) private readonly jwks: JwksService,
    @Inject(PRISMA_TOKEN) private readonly prisma: PrismaClient,
    @Inject(REDIS_TOKEN) private readonly redis: Redis,
    @Inject(MetricsService) private readonly metrics: MetricsService,
  ) {}

  afterInit(server: Server): void {
    server.use(async (socket, next) => {
      try {
        const authToken =
          (socket.handshake.auth?.token as string | undefined) ??
          (socket.handshake.headers.authorization?.startsWith('Bearer ')
            ? socket.handshake.headers.authorization.slice('Bearer '.length).trim()
            : undefined);

        if (!authToken) {
          next(new Error('UNAUTHORIZED'));
          return;
        }

        const verified = await this.jwks.verifyAccessToken(authToken);
        (socket.data as SocketPrincipalData) = {
          userId: verified.sub,
          tenantId: verified.tenantId,
          role: verified.role,
          sid: verified.sid,
        };
        next();
      } catch {
        next(new Error('UNAUTHORIZED'));
      }
    });
  }

  async handleConnection(client: Socket): Promise<void> {
    const data = client.data as SocketPrincipalData | undefined;
    if (!data?.tenantId || !data?.userId) {
      client.disconnect(true);
      return;
    }

    this.metrics.wsActiveConnections.inc();

    // Strictly server-derived room joins from verified JWT claims
    await client.join(SOCKET_ROOMS.triage(data.tenantId));
    await client.join(SOCKET_ROOMS.agent(data.tenantId, data.userId));
    if (data.role === 'OWNER' || data.role === 'ADMIN') {
      await client.join(SOCKET_ROOMS.slaAlerts(data.tenantId));
    }
  }

  handleDisconnect(): void {
    this.metrics.wsActiveConnections.dec();
  }

  @SubscribeMessage('ticket:subscribe')
  async handleTicketSubscribe(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { ticketId?: string; state?: 'viewing' | 'drafting' },
  ) {
    const data = client.data as SocketPrincipalData | undefined;
    if (!data?.tenantId || !payload?.ticketId) {
      return { ok: false, error: 'INVALID_REQUEST' };
    }

    const exists = await withTenantTransaction(this.prisma, data.tenantId, (tx) =>
      tx.ticket.findFirst({
        where: { id: payload.ticketId, tenantId: data.tenantId },
        select: { id: true },
      }),
    );

    if (!exists) {
      return { ok: false, error: 'TICKET_NOT_FOUND' };
    }

    const room = SOCKET_ROOMS.ticket(data.tenantId, exists.id);
    await client.join(room);

    const presenceKey = REDIS_KEYS.ticketPresence(data.tenantId, exists.id);
    const state = payload.state === 'drafting' ? 'drafting' : 'viewing';
    await this.redis.hset(presenceKey, data.userId, state);
    await this.redis.expire(presenceKey, 45);

    const presence = await this.redis.hgetall(presenceKey);
    this.server.to(room).emit('agent:presence', {
      ticketId: exists.id,
      userId: data.userId,
      state,
      viewers: presence,
    });

    return { ok: true, room };
  }

  @SubscribeMessage('ticket:unsubscribe')
  async handleTicketUnsubscribe(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { ticketId?: string },
  ) {
    const data = client.data as SocketPrincipalData | undefined;
    if (!data?.tenantId || !payload?.ticketId) {
      return { ok: false };
    }

    const room = SOCKET_ROOMS.ticket(data.tenantId, payload.ticketId);
    await client.leave(room);

    const presenceKey = REDIS_KEYS.ticketPresence(data.tenantId, payload.ticketId);
    await this.redis.hdel(presenceKey, data.userId);
    const presence = await this.redis.hgetall(presenceKey);
    this.server.to(room).emit('agent:presence', {
      ticketId: payload.ticketId,
      userId: data.userId,
      state: 'left',
      viewers: presence,
    });

    return { ok: true };
  }
}
