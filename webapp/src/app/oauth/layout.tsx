import type { ReactNode } from "react";
import { WithNavigation } from "@/components/with-navigation";
import { MessageScope } from "@/i18n/message-scope";

export default function OauthLayout({ children }: { children: ReactNode }) {
  return (
    <WithNavigation>
      <MessageScope scope="oauth">{children}</MessageScope>
    </WithNavigation>
  );
}
