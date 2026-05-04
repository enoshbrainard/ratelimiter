import './globals.css';
import { Toaster } from '@/components/ui/sonner';

export const metadata = {
  title: 'Rate Limiter Simulator',
  description: 'Simulate Sliding Window and Token Bucket rate limiting in real time.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="antialiased">
        {children}
        <Toaster richColors position="top-right" />
      </body>
    </html>
  );
}
