'use client';

import Link from 'next/link';
import { useParams, usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  Activity,
  BookOpen,
  ExternalLink,
  Inbox,
  LogOut,
  Radio,
  Server,
  Shield,
  Webhook,
} from 'lucide-react';
import {
  API_BASE,
  type PulseSession,
  WS_BASE,
  clearSession,
  getSession,
  startDemoSession,
} from '@/lib/api';

interface ConsoleShellProps {
  children: ReactNode;
  onSocketEvent?: (event: string, payload: unknown) => void;
  onReconnectSync?: () => void;
}

export function ConsoleShell({ children, onSocketEvent, onReconnectSync }: ConsoleShellProps) {
  const params = useParams<{ tenantSlug: string }>();
  const pathname = usePathname();
  const router = useRouter();
  const tenantSlug = params.tenantSlug ?? 'fintech-ops-demo';

  const [session, setSession] = useState<PulseSession | null>(null);
  const [wsStatus, setWsStatus] = useState<'connecting' | 'live' | 'offline'>('connecting');
  const [slaBanner, setSlaBanner] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const init = async () => {
      let current = getSession();
      if (!current && tenantSlug === 'fintech-ops-demo') {
        try {
          current = await startDemoSession();
        } catch {
          // API unreachable
        }
      }
      if (active) {
        setSession(current);
      }
    };
    void init();
    return () => {
      active = false;
    };
  }, [tenantSlug]);

  useEffect(() => {
    if (!session?.accessToken) {
      setWsStatus('offline');
      return;
    }

    const socket: Socket = io(WS_BASE, {
      auth: { token: session.accessToken },
      transports: ['websocket', 'polling'],
    });

    let hadDisconnect = false;

    socket.on('connect', () => {
      setWsStatus('live');
      if (hadDisconnect) {
        onReconnectSync?.();
      }
    });

    socket.on('disconnect', () => {
      hadDisconnect = true;
      setWsStatus('offline');
    });

    socket.on('connect_error', () => {
      setWsStatus('offline');
    });

    const events = [
      'ticket:created',
      'ticket:triaged',
      'ticket:escalated',
      'ticket:updated',
      'sla:warning',
      'sla:breached',
    ];

    for (const evt of events) {
      socket.on(evt, (payload: unknown) => {
        if (evt === 'sla:warning' || evt === 'sla:breached') {
          setSlaBanner(`${evt.toUpperCase()} received for ticket`);
        }
        onSocketEvent?.(evt, payload);
      });
    }

    return () => {
      socket.disconnect();
    };
  }, [session?.accessToken, onSocketEvent, onReconnectSync]);

  const navItems = [
    { href: `/t/${tenantSlug}/overview`, label: 'Overview', icon: Activity },
    { href: `/t/${tenantSlug}/tickets`, label: 'Tickets & AI', icon: Inbox },
    { href: `/t/${tenantSlug}/knowledge`, label: 'Knowledge RAG', icon: BookOpen },
    { href: `/t/${tenantSlug}/integrations`, label: 'Integrations', icon: Webhook },
    { href: `/t/${tenantSlug}/security`, label: 'Security & Audit', icon: Shield },
    { href: `/t/${tenantSlug}/ops`, label: 'Queue Ops', icon: Server },
  ];

  const handleLogout = () => {
    clearSession();
    router.push('/');
  };

  return (
    <div className="flex min-h-screen bg-[#090d16] text-slate-100">
      <aside className="flex w-64 shrink-0 flex-col border-r border-slate-800/80 bg-[#0d1320] p-4">
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <div>
            <div className="text-sm font-semibold tracking-tight text-slate-50">PulseDesk AI</div>
            <div className="mt-0.5 font-mono text-xs text-slate-400">{tenantSlug}</div>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${
              wsStatus === 'live'
                ? 'bg-emerald-500/15 text-emerald-300'
                : wsStatus === 'connecting'
                  ? 'bg-amber-500/15 text-amber-300'
                  : 'bg-rose-500/15 text-rose-300'
            }`}
          >
            <Radio className="h-3 w-3" />
            {wsStatus}
          </span>
        </div>

        <nav className="mt-4 flex flex-1 flex-col gap-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition ${
                  active
                    ? 'bg-sky-500/15 font-medium text-sky-300'
                    : 'text-slate-300 hover:bg-slate-800/60 hover:text-slate-50'
                }`}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </Link>
            );
          })}

          <a
            href={`${API_BASE}/api/v1/docs`}
            target="_blank"
            rel="noreferrer"
            className="mt-2 flex items-center justify-between rounded-lg border border-slate-800 px-3 py-2 text-xs text-slate-300 hover:border-slate-700 hover:text-slate-50"
          >
            <span>OpenAPI 3.1 Swagger</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </nav>

        <div className="border-t border-slate-800 pt-4 text-xs text-slate-400">
          {session ? (
            <div className="flex items-center justify-between gap-2">
              <div className="truncate">
                <div className="truncate font-medium text-slate-200">{session.user.fullName}</div>
                <div className="font-mono text-[11px] text-slate-400">{session.user.role}</div>
              </div>
              <button
                onClick={handleLogout}
                title="Sign out"
                className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <Link href="/" className="text-sky-400 hover:underline">
              Sign in or Launch Demo
            </Link>
          )}
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {slaBanner && (
          <div className="flex items-center justify-between border-b border-amber-500/30 bg-amber-500/10 px-6 py-2 text-xs text-amber-200">
            <span>{slaBanner}</span>
            <button onClick={() => setSlaBanner(null)} className="underline">
              Dismiss
            </button>
          </div>
        )}
        <main className="flex-1 p-6">{children}</main>
      </div>
    </div>
  );
}
