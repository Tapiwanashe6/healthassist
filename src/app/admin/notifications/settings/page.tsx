import { NotificationSettings } from "@/components/notifications/notification-settings";

export const metadata = { title: "Notification settings" };

export default function AdminNotificationSettingsPage() {
  return <NotificationSettings workspace="admin" />;
}
