import { Tabs as RadixTabs } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "../lib/cn";

export const Tabs = RadixTabs.Root;

export function TabsList({ className, ...props }: ComponentProps<typeof RadixTabs.List>) {
  // The strip may scroll sideways, never up or down: `overflow-x-auto` alone makes the vertical axis `auto` too, so nothing
  // may stick out of it. The divider is an inset shadow (not a border) for the active underline to sit on it without that.
  return (
    <RadixTabs.List
      className={cn("flex gap-6 overflow-x-auto overflow-y-hidden shadow-[inset_0_-1px_0_var(--sf-border)]", className)}
      {...props}
    />
  );
}

export function TabsTrigger({ className, ...props }: ComponentProps<typeof RadixTabs.Trigger>) {
  return (
    <RadixTabs.Trigger
      className={cn(
        "flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 border-transparent text-sm font-semibold text-fg-muted transition-colors duration-[var(--sf-dur-fast)] ease-spring hover:text-fg data-[state=active]:border-fg data-[state=active]:text-fg",
        className,
      )}
      {...props}
    />
  );
}

export function TabsContent({ className, ...props }: ComponentProps<typeof RadixTabs.Content>) {
  return <RadixTabs.Content className={cn("animate-sf-fade-in pt-5", className)} {...props} />;
}
