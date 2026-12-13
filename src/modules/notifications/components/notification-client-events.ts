import type { MarkAllNotificationsReadResult, NotificationSelectionOperation, NotificationSelectionResult } from "../types";

export const NOTIFICATIONS_MARKED_ALL_READ_EVENT = "partner:notifications-marked-all-read";
export const NOTIFICATION_DISMISSED_EVENT = "partner:notification-dismissed";

export function notifyAllNotificationsRead(result: MarkAllNotificationsReadResult): void {
  window.dispatchEvent(new CustomEvent(NOTIFICATIONS_MARKED_ALL_READ_EVENT, { detail: result }));
}

export function notifyNotificationDismissed(notificationId: string): void {
  window.dispatchEvent(new CustomEvent(NOTIFICATION_DISMISSED_EVENT, { detail: { notificationId } }));
}

export const NOTIFICATION_SELECTION_CHANGED_EVENT = "partner:notification-selection";
export type NotificationChange = NotificationSelectionResult & { operation: NotificationSelectionOperation };

export function notifySelectionChanged(detail: NotificationChange) {
  window.dispatchEvent(new CustomEvent(NOTIFICATION_SELECTION_CHANGED_EVENT, { detail }));
}
