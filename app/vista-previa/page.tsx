import type { Metadata } from 'next';
import BrandSurface from '@/components/landing/BrandSurface';
import LandingHome from '@/components/landing/LandingHome';
import SmoothScroll from '@/components/SmoothScroll';
import '../globals.css';

export const metadata: Metadata = {
  title: 'Propuesta de portada · Vendemia',
  robots: { index: false, follow: false },
  alternates: { canonical: '/' },
};

export default function Page() {
  return (
    <BrandSurface>
      <SmoothScroll />
      <LandingHome />
    </BrandSurface>
  );
}
