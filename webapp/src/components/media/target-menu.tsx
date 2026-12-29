"use client";

import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/** The speakers to choose from. A menu, not a select: with the arrow keys a select would act on every speaker passed. */
export function TargetMenu({
  label,
  targets,
  disabled,
  onPick,
}: {
  label: string;
  targets: { id: string; name: string }[];
  disabled: boolean;
  onPick: (id: string) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className="h-auto min-h-11 max-w-full whitespace-normal" disabled={disabled}>
          {label}
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-w-[min(24rem,calc(100vw-2rem))]">
        {targets.map((target) => (
          <DropdownMenuItem
            key={target.id}
            className="min-h-11 [overflow-wrap:anywhere]"
            onSelect={() => onPick(target.id)}
          >
            {target.name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
