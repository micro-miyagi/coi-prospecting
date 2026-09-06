import * as React from "react";
import * as Popover from "@radix-ui/react-popover";
import { Info } from "lucide-react";

export function HelpTooltip({ children, ariaLabel }: { children: React.ReactNode, ariaLabel: string }) {
  return (
    <Popover.Root>
      <Popover.Trigger
        type="button"
        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full p-2 text-[#999999] hover:bg-[#F5F5F5] hover:text-[#111111] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#111111] focus-visible:ring-offset-1 transition-colors"
        aria-label={ariaLabel}
      >
        <Info size={14} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="center"
          sideOffset={6}
          className="z-50 max-w-[280px] rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] px-3 py-2.5 text-xs text-[#111111] shadow-sm animate-in fade-in zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out data-[state=closed]:zoom-out-95"
        >
          {children}
          <Popover.Arrow className="fill-[#DDDDDD]" />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
