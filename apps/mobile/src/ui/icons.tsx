import type { LucideIcon } from "lucide-react-native";
import {
  ArrowRight,
  Bell,
  ChartColumn,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleArrowDown,
  CircleCheck,
  Cloud,
  EllipsisVertical,
  Eye,
  EyeOff,
  GraduationCap,
  House,
  Inbox,
  LockKeyhole,
  Minus,
  MoreHorizontal,
  Package,
  Percent,
  Phone,
  Pencil,
  Plus,
  RefreshCw,
  Repeat,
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
  | "alert" | "filter" | "cloud" | "search" | "refresh" | "bell" | "send" | "edit" | "minus" | "more" | "moreVertical" | "chevronDown" | "chevronRight" | "user" | "lock" | "eye" | "eyeOff" | "empty" | "percent" | "management" | "reached" | "phone" | "repeat" | "learn" | "downloaded";

/** Every app icon is a Lucide component (same family as the site, lucide-react). No hand-drawn View shapes. */
export const ICON_COMPONENTS: Record<IconName, LucideIcon> = {
  home: House,
  customers: Users,
  sales: ShoppingCart, // site nav-items: Vendas = ShoppingCart (PAR-1)
  catalog: Package, // site nav-items: Catálogo = Package (PAR-1)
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
  moreVertical: EllipsisVertical,
  chevronDown: ChevronDown,
  chevronRight: ChevronRight,
  user: UserRound,
  lock: LockKeyhole,
  eye: Eye,
  eyeOff: EyeOff,
  empty: Inbox,
  percent: Percent,
  management: ChartColumn,
  reached: CircleCheck,
  phone: Phone,
  repeat: Repeat,
  learn: GraduationCap,
  downloaded: CircleArrowDown,
};

export function Icon({ name, color, size = 24, strokeWidth = 2 }: { name: IconName; color: string; size?: number; strokeWidth?: number }) {
  const Component = ICON_COMPONENTS[name];
  return <Component color={color} size={size} strokeWidth={strokeWidth} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />;
}
