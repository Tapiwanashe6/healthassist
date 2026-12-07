import { NotificationSettings } from "@/components/notifications/notification-settings";

export const metadata = { title: "Notification settings" };

export default function VerificationNotificationSettingsPage() {
  return <NotificationSettings workspace="verification" />;
}
