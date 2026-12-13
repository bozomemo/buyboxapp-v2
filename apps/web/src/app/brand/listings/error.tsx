'use client';
import { ErrorState } from '@/components/ui';
export default function ListingError({ retry }: { retry: () => void }) {
  return <ErrorState message="İlanlar yüklenemedi." onRetry={retry} />;
}
