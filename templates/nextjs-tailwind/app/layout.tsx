import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Generated Site',
  description: 'A website built by the DeepSeek automation harness.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
