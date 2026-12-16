import { Tabs } from 'expo-router';
import { PaperTabBar } from '@/components/navigation/PaperTabBar';
import { TabIcon } from '@/components/icons/TabIcon';
import { fontFamilies } from '@/lib/design-tokens';

export default function TabLayout() {
  return (
    <Tabs
      tabBar={(props: any) => <PaperTabBar {...props} />}
      screenOptions={{
        headerShown: false,
        animation: 'shift',
        tabBarLabelStyle: {
          fontFamily: fontFamilies.sansMedium,
          fontSize: 12,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Dashboard',
          tabBarIcon: ({ color }) => <TabIcon name="home" color={color} />,
        }}
      />
      <Tabs.Screen
        name="frameworks"
        options={{
          title: 'Frameworks',
          tabBarIcon: ({ color }) => <TabIcon name="frameworks" color={color} />,
        }}
      />
      <Tabs.Screen
        name="risks"
        options={{
          title: 'Risks',
          tabBarIcon: ({ color }) => <TabIcon name="risks" color={color} />,
        }}
      />
      <Tabs.Screen
        name="tasks"
        options={{
          title: 'Tasks',
          tabBarIcon: ({ color }) => <TabIcon name="tasks" color={color} />,
        }}
      />
      <Tabs.Screen
        name="ai"
        options={{
          title: 'Assistant',
          tabBarIcon: ({ color }) => <TabIcon name="ai" color={color} />,
        }}
      />

      {/* Detail & create routes — navigable, never shown on tab bar */}
      <Tabs.Screen name="frameworks/[frameworkId]" options={{ tabBarItemStyle: { display: 'none' } }} />
      <Tabs.Screen name="frameworks/[frameworkId]/[controlId]" options={{ tabBarItemStyle: { display: 'none' } }} />
      <Tabs.Screen name="frameworks/add" options={{ tabBarItemStyle: { display: 'none' } }} />
      <Tabs.Screen name="frameworks/new" options={{ tabBarItemStyle: { display: 'none' } }} />
      <Tabs.Screen name="risks/new" options={{ tabBarItemStyle: { display: 'none' } }} />
      <Tabs.Screen name="risks/[riskId]" options={{ tabBarItemStyle: { display: 'none' } }} />
      <Tabs.Screen name="risks/[riskId]/edit" options={{ tabBarItemStyle: { display: 'none' } }} />
      <Tabs.Screen name="tasks/new" options={{ tabBarItemStyle: { display: 'none' } }} />
      <Tabs.Screen name="tasks/[taskId]" options={{ tabBarItemStyle: { display: 'none' } }} />
    </Tabs>
  );
}
