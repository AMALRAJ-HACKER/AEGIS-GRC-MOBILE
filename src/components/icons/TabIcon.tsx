import { CheckSquare, Home, Layers, ShieldAlert, Sparkles } from 'lucide-react-native';
import { colors } from '@/lib/design-tokens';

export type TabIconName = 'home' | 'index' | 'frameworks' | 'risks' | 'tasks' | 'ai';

export function TabIcon({ name, color, size = 20 }: { name: TabIconName; color?: any; size?: number }) {
  const sw = 1.75;
  const resolved = typeof color === 'string' ? color : colors.navy;
  if (name === 'frameworks') return <Layers color={resolved} size={size} strokeWidth={sw} />;
  if (name === 'risks') return <ShieldAlert color={resolved} size={size} strokeWidth={sw} />;
  if (name === 'tasks') return <CheckSquare color={resolved} size={size} strokeWidth={sw} />;
  if (name === 'ai') return <Sparkles color={resolved} size={size} strokeWidth={sw} />;
  return <Home color={resolved} size={size} strokeWidth={sw} />;
}

export function AnimatedTabIcon({ name, focused }: { name: TabIconName; focused: boolean }) {
  return <TabIcon name={name} color={focused ? colors.accent : colors.inkMuted} size={20} />;
}
