import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  FileText,
  Layers,
  Lock,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react-native';
import { colors } from '@/lib/design-tokens';

type IconProps = { color?: string; size?: number };

const STROKE_WIDTH = 1.75;

export function ShieldCheckIcon({ color = colors.navy, size = 22 }: IconProps) {
  return <ShieldCheck color={color} size={size} strokeWidth={STROKE_WIDTH} />;
}

export function SearchIcon({ color = colors.inkMuted, size = 18 }: IconProps) {
  return <Search color={color} size={size} strokeWidth={STROKE_WIDTH} />;
}

export function PencilIcon({ color = colors.navy, size = 18 }: IconProps) {
  return <Pencil color={color} size={size} strokeWidth={STROKE_WIDTH} />;
}

export function AlertTriangleIcon({ color = colors.amberText, size = 22 }: IconProps) {
  return <AlertTriangle color={color} size={size} strokeWidth={STROKE_WIDTH} />;
}

export function PlusIcon({ color = colors.white, size = 18 }: IconProps) {
  return <Plus color={color} size={size} strokeWidth={STROKE_WIDTH} />;
}

export function CheckIcon({ color = colors.emerald, size = 18 }: IconProps) {
  return <Check color={color} size={size} strokeWidth={STROKE_WIDTH} />;
}

export function CalendarIcon({ color = colors.inkMuted, size = 18 }: IconProps) {
  return <Calendar color={color} size={size} strokeWidth={STROKE_WIDTH} />;
}

export function ChevronLeftIcon({ color = colors.navy, size = 20 }: IconProps) {
  return <ChevronLeft color={color} size={size} strokeWidth={STROKE_WIDTH} />;
}

export function ChevronRightIcon({ color = colors.navy, size = 20 }: IconProps) {
  return <ChevronRight color={color} size={size} strokeWidth={STROKE_WIDTH} />;
}

export function XIcon({ color = colors.inkMuted, size = 18 }: IconProps) {
  return <X color={color} size={size} strokeWidth={STROKE_WIDTH} />;
}

export function ArrowRightIcon({ color = colors.navy, size = 18 }: IconProps) {
  return <ArrowRight color={color} size={size} strokeWidth={STROKE_WIDTH} />;
}

export function FileTextIcon({ color = colors.navy, size = 22 }: IconProps) {
  return <FileText color={color} size={size} strokeWidth={STROKE_WIDTH} />;
}

export function LayersIcon({ color = colors.navy, size = 22 }: IconProps) {
  return <Layers color={color} size={size} strokeWidth={STROKE_WIDTH} />;
}

export function LockIcon({ color = colors.navy, size = 22 }: IconProps) {
  return <Lock color={color} size={size} strokeWidth={STROKE_WIDTH} />;
}

export function ActivityIcon({ color = colors.navy, size = 22 }: IconProps) {
  return <Activity color={color} size={size} strokeWidth={STROKE_WIDTH} />;
}
