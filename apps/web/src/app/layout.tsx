import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'OverB2B — Infraestrutura Inteligente de Cold Email, Warmup & Unibox IA',
  description:
    'Plataforma multi-cliente de outbound B2B com MX Routing automático, plain-text, warmup nativo/híbrido e Unibox com triagem por IA.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body className="min-h-screen font-sans antialiased">{children}</body>
    </html>
  );
}
