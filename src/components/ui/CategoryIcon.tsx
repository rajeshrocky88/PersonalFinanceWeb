import {
  ArrowLeftRight,
  Briefcase,
  Car,
  CreditCard,
  Film,
  Gift,
  Heart,
  Home,
  Plane,
  Repeat,
  Shield,
  ShoppingBag,
  ShoppingCart,
  Tag,
  TrendingUp,
  Utensils,
  Wifi,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react';

export const CATEGORY_ICON_MAP: Record<string, LucideIcon> = {
  home: Home,
  wifi: Wifi,
  shield: Shield,
  zap: Zap,
  'shopping-cart': ShoppingCart,
  utensils: Utensils,
  film: Film,
  'shopping-bag': ShoppingBag,
  car: Car,
  heart: Heart,
  repeat: Repeat,
  wrench: Wrench,
  gift: Gift,
  plane: Plane,
  briefcase: Briefcase,
  'trending-up': TrendingUp,
  'arrow-left-right': ArrowLeftRight,
  'credit-card': CreditCard,
  tag: Tag,
};

export const CATEGORY_ICON_OPTIONS = Object.keys(CATEGORY_ICON_MAP);

export function CategoryIcon({
  name,
  className = 'h-3.5 w-3.5',
}: {
  name: string;
  className?: string;
}) {
  const Icon = CATEGORY_ICON_MAP[name] ?? Tag;
  return <Icon className={className} />;
}
