/**
 * The server pings `orders` (RT-1, content-free) when an order changed and again after it re-read the sales behind
 * "Realizado". Screens that show those figures subscribe here and read them again.
 */
import { useEffect, useState } from "react";

const listeners = new Set<() => void>();

export function notifyOrdersPing(): void {
  for (const listener of listeners) listener();
}

/** A number that grows on every ping: put it in an effect's dependencies. */
export function useOrdersPing(): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    const listener = () => setCount((current) => current + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return count;
}
