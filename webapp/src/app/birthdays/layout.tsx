import type { ReactNode } from "react";
import { WithNavigation } from "@/components/with-navigation";
import { MessageScope } from "@/i18n/message-scope";

export default function BirthdaysLayout({ children }: { children: ReactNode }) {
  return (
    <WithNavigation>
      <MessageScope scope="birthdays">{children}</MessageScope>
    </WithNavigation>
  );
}
