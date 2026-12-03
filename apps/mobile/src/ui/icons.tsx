import type { LucideIcon } from "lucide-react-native";
import {
  ArrowRight,
  Bell,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  Cloud,
  Eye,
  EyeOff,
  FileText,
  House,
  Inbox,
  LayoutGrid,
  LockKeyhole,
  Minus,
  MoreHorizontal,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShoppingCart,
  SlidersHorizontal,
  TriangleAlert,
  UserRound,
  Users,
  X,
} from "lucide-react-native";

export type IconName =
  | "home" | "customers" | "sales" | "catalog" | "profile" | "products" | "cart" | "check" | "close" | "select" | "plus" | "arrow" | "back"
  | "alert" | "filter" | "cloud" | "search" | "refresh" | "bell" | "send" | "edit" | "minus" | "more" | "chevronDown" | "user" | "lock" | "eye" | "eyeOff" | "empty";

/** Every app icon is a Lucide component (same family as the site, lucide-react). No hand-drawn View shapes. */
export const ICON_COMPONENTS: Record<IconName, LucideIcon> = {
  home: House,
  customers: Users,
  sales: FileText,
  catalog: LayoutGrid,
  profile: UserRound,
  products: Package,
  cart: ShoppingCart,
  check: Check,
  close: X,
  select: CheckSquare,
  plus: Plus,
  arrow: ArrowRight,
  back: ChevronLeft,
  alert: TriangleAlert,
  filter: SlidersHorizontal,
  cloud: Cloud,
  search: Search,
  refresh: RefreshCw,
  bell: Bell,
  send: Send,
  edit: Pencil,
  minus: Minus,
  more: MoreHorizontal,
  chevronDown: ChevronDown,
  user: UserRound,
  lock: LockKeyhole,
  eye: Eye,
  eyeOff: EyeOff,
  empty: Inbox,
};

export function Icon({ name, color, size = 24, strokeWidth = 2 }: { name: IconName; color: string; size?: number; strokeWidth?: number }) {
  const Component = ICON_COMPONENTS[name];
  return <Component color={color} size={size} strokeWidth={strokeWidth} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />;
}
