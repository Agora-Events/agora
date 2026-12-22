import { Tabs } from 'expo-router';
import React from 'react';
import { TabBarIcon } from '@/components/navigation/TabBarIcon';
import { useTheme } from '@/hooks/useTheme';
import { useAuth } from '@/hooks/useAuth';
import { hasDraft } from '@/utils/draftStorage';

export default function TabLayout() {
  const { theme, palette, colorScheme } = useTheme();
  const { user } = useAuth();
  const [hasUnsavedDraft, setHasUnsavedDraft] = React.useState(false);

  // Check for unsaved drafts when navigating to discover tab
  React.useEffect(() => {
    if (user?.walletAddress) {
      hasDraft(user.walletAddress).then(setHasUnsavedDraft);
    }
  }, [user?.walletAddress]);

  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: palette.primaryYellow,
        tabBarInactiveTintColor: theme.icon,
        tabBarStyle: {
          backgroundColor: theme.background,
          borderTopWidth: 1,
          borderTopColor: colorScheme === 'dark' ? '#1E1E20' : '#E5E5EA',
          height: 60,
          paddingBottom: 8,
          paddingTop: 8,
        },
        headerStyle: {
          backgroundColor: theme.background,
          borderBottomWidth: 1,
          borderBottomColor: colorScheme === 'dark' ? '#1E1E20' : '#E5E5EA',
        },
        headerTitleStyle: {
          color: theme.text,
          fontWeight: 'bold',
        },
        headerShown: true,
      }}>
      <Tabs.Screen
        name="discover"
        options={{
          title: 'Discover',
          tabBarIcon: ({ color, focused }) => (
            <TabBarIcon name={focused ? 'compass' : 'compass-outline'} color={color} />
          ),
          tabBarBadge: hasUnsavedDraft ? '✎' : undefined,
        }}
      />
      <Tabs.Screen
        name="tickets"
        options={{
          title: 'Tickets',
          tabBarIcon: ({ color, focused }) => (
            <TabBarIcon name={focused ? 'ticket' : 'ticket-outline'} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Profile',
          tabBarIcon: ({ color, focused }) => (
            <TabBarIcon name={focused ? 'person' : 'person-outline'} color={color} />
          ),
        }}
      />
    </Tabs>
  );
}
