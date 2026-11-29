import type { Metadata } from 'next';
import { DM_Sans, JetBrains_Mono, Plus_Jakarta_Sans } from 'next/font/google';
import './globals.css';

const jakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-jakarta',
});

const dmSans = DM_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-dm-sans',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-jetbrains-mono',
});

export const metadata: Metadata = {
  title: 'FrameTwo — Watch Together in Real Time',
  description:
    'Private co-watching screening room for two with synchronized MP4 and HLS (.m3u8) playback and real-time chat.',
  openGraph: {
    title: 'FrameTwo — Watch Together in Real Time',
    description:
      'Private co-watching screening room for two with synchronized MP4 and HLS (.m3u8) playback and real-time chat.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'FrameTwo — Watch Together in Real Time',
    description:
      'Private co-watching screening room for two with synchronized MP4 and HLS (.m3u8) playback and real-time chat.',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${jakarta.variable} ${dmSans.variable} ${jetbrainsMono.variable} dark`}
    >
      <body className="min-h-screen bg-[#0B0D11] text-slate-100" suppressHydrationWarning>
        {children}
      </body>
    </html>
  );
}
