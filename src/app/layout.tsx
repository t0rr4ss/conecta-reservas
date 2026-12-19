import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Conecta Reservas',
  description: 'Plataforma de reservas e agendamentos da Conecta Digital.',
  icons: { icon: '/conecta.svg' },
  robots: { index: false, follow: false },
};

export default function RootLayout({children}:{children:React.ReactNode}){
  return <html lang="pt-BR"><body>{children}</body></html>;
}
