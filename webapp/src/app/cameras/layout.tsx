import type { ReactNode } from "react";
import { WithNavigation } from "@/components/with-navigation";
import { MessageScope } from "@/i18n/message-scope";

export default function CamerasLayout({ children }: { children: ReactNode }) {
  return (
    <WithNavigation>
      <MessageScope scope="cameras">{children}</MessageScope>
    </WithNavigation>
  );
}
