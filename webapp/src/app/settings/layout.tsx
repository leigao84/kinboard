import type { ReactNode } from "react";
import { WithNavigation } from "@/components/with-navigation";
import { MessageScope } from "@/i18n/message-scope";
import { SettingsShell } from "./settings-shell";

export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <WithNavigation>
      <MessageScope scope="settings">
        <SettingsShell>{children}</SettingsShell>
      </MessageScope>
    </WithNavigation>
  );
}
