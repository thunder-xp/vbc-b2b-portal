import type {
  NotificationListFilter,
  NotificationPage,
  NotificationPreference,
  NotificationChoice,
  NotificationSelectionOperation,
  NotificationSelectionResult,
  NotificationSummary,
  MarkAllNotificationsReadResult,
} from "../types";

export interface NotificationRepository {
  getSummary(companyId: string, limit?: number): Promise<NotificationSummary>;
  list(companyId: string, filter: NotificationListFilter): Promise<NotificationPage>;
  markRead(companyId: string, notificationId: string): Promise<string>;
  updateSelection(companyId: string, ids: string[], operation: NotificationSelectionOperation): Promise<NotificationSelectionResult>;
  markAllRead(companyId: string): Promise<MarkAllNotificationsReadResult>;
  dismiss(companyId: string, notificationId: string): Promise<string>;
  getPreferences(companyId: string): Promise<NotificationPreference[]>;
  setPreference(
    companyId: string,
    eventGroup: NotificationPreference["eventGroup"],
    choice: NotificationChoice,
    enabled: boolean,
  ): Promise<void>;
}
