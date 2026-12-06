import { NotificationsPage } from "@/components/notifications/notifications-page";

export const metadata = { title: "Notifications" };

export default function AdminNotificationsPage() {
  return <NotificationsPage workspace="admin" />;
}
