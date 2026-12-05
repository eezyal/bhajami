import { hasCloudConfig } from '@/lib/firestore-rest';
import { AdminPictureUpdatesPageClient } from '@/components/AdminPictureUpdatesPageClient';

export const dynamic = 'force-dynamic';

export default function AdminPictureUpdatesPage() {
  return <AdminPictureUpdatesPageClient cloudMode={hasCloudConfig()} />;
}
