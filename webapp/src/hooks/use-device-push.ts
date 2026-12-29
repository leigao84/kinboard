import { usePushNotifications } from "@/hooks/use-push-notifications";
import { useDesktopNotifications } from "@/hooks/use-desktop-notifications";

/**
 * This device's notification switch, for Settings → Notifications and the
 * setup's step: web push in a browser; inside the desktop app (RFC-025 §14)
 * the app shows the notifications itself, with none of web push's needs.
 */
export function useDevicePush(desktopFailedMessage: string) {
  const webPush = usePushNotifications();
  const desktop = useDesktopNotifications(desktopFailedMessage);
  const push = desktop.available
    ? {
        isSupported: true,
        unsupportedReason: null,
        permission: "granted" as const,
        isSubscribed: desktop.isSubscribed,
        isLoading: desktop.isLoading,
        error: desktop.error,
        subscribe: desktop.subscribe,
        unsubscribe: desktop.unsubscribe,
      }
    : webPush;
  return { ...push, desktop };
}
