import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'OverB2B — Prospecção Outbound, Warmup & Unibox IA | Ecossistema OverRoi',
  description:
    'Plataforma multi-cliente de cold email B2B com fluxos visuais, MX Routing automático, warmup híbrido e IA controlada pelo OverRoi ID.',
  icons: {
    icon: '/icon.svg',
    apple: '/icon.svg',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body className="min-h-screen font-sans antialiased">{children}</body>
    </html>
  );
}
