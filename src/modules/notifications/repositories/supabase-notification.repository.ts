import "server-only";

import { z } from "zod";

import { createClient } from "@/src/lib/supabase/server";

import { OPPORTUNITY_TYPES } from "../../commercial-opportunities/types";
import { PARTNER_NOTIFICATION_GROUPS } from "../domain/event-catalog";
import type { NotificationRepository } from "./notification.repository";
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

const itemSchema = z.object({
  id: z.string().uuid(),
  eventCode: z.string().min(1),
  // Catalog keys imported from 1C need not use the RFC UUID version/variant bits.
  productId: z.guid().nullish(),
  productName: z.string().nullish(),
  eventGroup: z.enum(PARTNER_NOTIFICATION_GROUPS),
  severity: z.enum(["critical", "warning", "information", "success"]),
  mandatory: z.boolean(),
  title: z.string(),
  message: z.string(),
  actionLabel: z.string().nullable(),
  actionUrl: z.string().nullable(),
  occurredAt: z.string(),
  readAt: z.string().nullable(),
  dismissedAt: z.string().nullable(),
  expiresAt: z.string(),
});

const summarySchema = z.object({
  unreadCount: z.number().int().nonnegative(),
  items: z.array(itemSchema),
});
const pageSchema = summarySchema.extend({
  nextCursor: z.object({
    occurredAt: z.string(),
    id: z.string().uuid(),
  }).nullable(),
});
const selectionSchema = z.object({
  ids: z.array(z.string().uuid()).max(50),
  unreadCount: z.number().int().nonnegative(),
  markedAt: z.string(),
});
const preferencesSchema = z.array(z.object({
  limitDaily: z.boolean(),
  disabledOpportunities: z.array(z.enum(OPPORTUNITY_TYPES)),
  eventGroup: z.enum(PARTNER_NOTIFICATION_GROUPS),
  inAppEnabled: z.boolean(),
  emailEnabled: z.boolean(),
  deliveryMode: z.enum(["immediate", "daily", "off"]),
}));
const markAllReadSchema = z.object({
  affectedCount: z.number().int().nonnegative(),
  unreadCount: z.number().int().nonnegative(),
  correlationId: z.string().uuid(),
  markedAt: z.string(),
});

export class NotificationRepositoryError extends Error {
  constructor(readonly safeCode?: string) {
    super("Notification data is unavailable.");
    this.name = "NotificationRepositoryError";
  }
}

export class SupabaseNotificationRepository implements NotificationRepository {
  async getSummary(companyId: string, limit = 8): Promise<NotificationSummary> {
    const client = await createClient();
    const { data, error } = await client.rpc("get_partner_notification_summary", {
      p_company_id: companyId,
      p_limit: limit,
    });
    const parsed = summarySchema.safeParse(data);
    if (error || !parsed.success) throw new NotificationRepositoryError(error?.code);
    return { ...parsed.data, items: parsed.data.items.map(withEmptyRelativeTime) };
  }

  async list(companyId: string, filter: NotificationListFilter): Promise<NotificationPage> {
    const client = await createClient();
    const { data, error } = await client.rpc("list_partner_notifications_v2", {
      p_company_id: companyId,
      p_event_group: filter.eventGroup ?? null,
      p_read: filter.read ?? null,
      p_cursor_occurred_at: filter.cursor?.occurredAt ?? null,
      p_cursor_id: filter.cursor?.id ?? null,
      p_page_size: filter.pageSize ?? 20,
    });
    const parsed = pageSchema.safeParse(data);
    if (error || !parsed.success) throw new NotificationRepositoryError(error?.code);
    return { ...parsed.data, items: parsed.data.items.map(withEmptyRelativeTime) };
  }

  async markRead(companyId: string, notificationId: string): Promise<string> {
    return this.mutateTimestamp("mark_partner_notification_read", {
      p_company_id: companyId,
      p_notification_id: notificationId,
    });
  }

  async updateSelection(
    companyId: string,
    ids: string[],
    operation: NotificationSelectionOperation,
  ): Promise<NotificationSelectionResult> {
    const client = await createClient();
    const { data, error } = await client.rpc("update_partner_notification_selection", {
      p_company_id: companyId,
      p_ids: ids,
      p_operation: operation,
    });
    const parsed = selectionSchema.safeParse(data);
    if (error || !parsed.success) throw new NotificationRepositoryError(error?.code);
    return parsed.data;
  }

  async markAllRead(companyId: string): Promise<MarkAllNotificationsReadResult> {
    const client = await createClient();
    const { data, error } = await client.rpc("mark_all_partner_notifications_read_v2", {
      p_company_id: companyId,
    });
    const parsed = markAllReadSchema.safeParse(data);
    if (error || !parsed.success) throw new NotificationRepositoryError(error?.code);
    return parsed.data;
  }

  async dismiss(companyId: string, notificationId: string): Promise<string> {
    return this.mutateTimestamp("dismiss_partner_notification", {
      p_company_id: companyId,
      p_notification_id: notificationId,
    });
  }

  async getPreferences(companyId: string): Promise<NotificationPreference[]> {
    const client = await createClient();
    const { data, error } = await client.rpc("get_partner_notification_preferences_v2", {
      p_company_id: companyId,
    });
    const parsed = preferencesSchema.safeParse(data);
    if (error || !parsed.success) throw new NotificationRepositoryError(error?.code);
    return parsed.data;
  }

  async setPreference(
    companyId: string,
    eventGroup: NotificationPreference["eventGroup"],
    choice: NotificationChoice,
    enabled: boolean,
  ): Promise<void> {
    const client = await createClient();
    const { error } = await client.rpc("set_partner_notification_choice", {
      p_company_id: companyId,
      p_event_group: eventGroup,
      p_choice: choice,
      p_enabled: enabled,
    });
    if (error) throw new NotificationRepositoryError(error.code);
  }

  private async mutateTimestamp(
    rpc: "mark_partner_notification_read" | "dismiss_partner_notification",
    input: { p_company_id: string; p_notification_id: string },
  ): Promise<string> {
    const client = await createClient();
    const { data, error } = await client.rpc(rpc, input);
    if (error || typeof data !== "string") throw new NotificationRepositoryError(error?.code);
    return data;
  }
}

function withEmptyRelativeTime(item: z.infer<typeof itemSchema>) {
  return { ...item, relativeTime: "" };
}
