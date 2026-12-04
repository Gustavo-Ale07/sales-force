import { canUseCommercial } from "@salesforce/contracts";
import { useQuery } from "@tanstack/react-query";
import { notificationsQueryOptions } from "./api-tasks";
import { useApi } from "./app-context";
import { isOperationsRole } from "./operations-role";
import { phase1Notifications } from "./phase1";

/** Unread notifications for the bell in the top bar. Shares the query of the notifications screen (same key), so it costs no extra request there. */
export function useUnreadNotifications(role: string | undefined): number {
  const api = useApi();
  const query = useQuery({ ...notificationsQueryOptions(api, false), enabled: role !== undefined && canUseCommercial(role) && !isOperationsRole(role), retry: false });
  return phase1Notifications(query.data?.items ?? []).filter((item) => item.readAt === null).length;
}
