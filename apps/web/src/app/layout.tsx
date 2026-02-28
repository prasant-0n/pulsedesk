import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'PulseDesk AI — Support, RAG Triage & Telemetry Operations',
  description:
    'Multi-tenant real-time AI support triage, grounded RAG copilot, and webhook telemetry operations console.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
