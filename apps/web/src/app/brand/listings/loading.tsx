import { LoadingState } from '@/components/ui';
export default function LoadingListings() {
  return <LoadingState message="İlanlar yükleniyor…" skeletonRows={6} />;
}
