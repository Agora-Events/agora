import React, { useEffect, useMemo } from 'react';
import { ThemeProvider as NavThemeProvider, DarkTheme, DefaultTheme } from '@react-navigation/native';
import { useFonts } from 'expo-font';
import { Stack, useRouter, useSegments } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import * as Linking from 'expo-linking';
import 'react-native-reanimated';

import { ThemeProvider, useThemeContext } from '@/context/ThemeContext';
import { useAuth } from '@/hooks/useAuth';
import ErrorBoundary from '@/components/ui/ErrorBoundary';
import AppStatusBar from '@/components/ui/AppStatusBar';
import { Colors } from '@/constants/Colors';
import OfflineFallbackScreen from '@/components/OfflineFallbackScreen';

// Prevent the splash screen from auto-hiding before asset loading is complete.
SplashScreen.preventAutoHideAsync();

/**
 * Builds a react-navigation theme from the current Agora theme tokens.
 * Re-runs whenever colorScheme changes so the navigator updates instantly.
 */
function useAgoraNavTheme() {
  const { colorScheme } = useThemeContext();

  return useMemo(() => {
    const base = colorScheme === 'dark' ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        background: Colors[colorScheme].background,
        primary: Colors.primaryYellow,
        card: Colors[colorScheme].background,
        text: Colors[colorScheme].text,
        border: colorScheme === 'dark' ? '#1E1E20' : '#E5E5EA',
        notification: Colors.primaryYellow,
      },
    };
  }, [colorScheme]);
}

/**
 * Extract event ID from various URL patterns
 * Supports:
 * - Mobile: /event/:uuid
 * - Web: /events/:uuid
 * - App links: https://agora.events/events/:uuid
 * - Universal links: https://yourdomain.com/events/:uuid
 */
function getEventIdFromUrl(url: string): string | null {
  try {
    const urlObj = new URL(url);
    const pathParts = urlObj.pathname.split('/').filter(Boolean);
    
    // Find the event ID (UUID format) in the path
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    
    for (let i = 0; i < pathParts.length; i++) {
      if (pathParts[i] === 'event' && pathParts[i + 1] && uuidRegex.test(pathParts[i + 1])) {
        return pathParts[i + 1];
      }
      if (pathParts[i] === 'events' && pathParts[i + 1] && uuidRegex.test(pathParts[i + 1])) {
        return pathParts[i + 1];
      }
    }
    
    return null;
  } catch (error) {
    console.error('Error parsing URL:', error);
    return null;
  }
}

/**
 * Extract ticket ID from various URL patterns
 * Supports:
 * - /ticket/:uuid
 * - /tickets/:uuid
 * - https://agora.events/tickets/:uuid
 * - https://agora.events/ticket/:uuid
 */
function getTicketIdFromUrl(url: string): string | null {
  try {
    const urlObj = new URL(url);
    const pathParts = urlObj.pathname.split('/').filter(Boolean);
    
    // Find the ticket ID (UUID format) in the path
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    
    for (let i = 0; i < pathParts.length; i++) {
      if (pathParts[i] === 'ticket' && pathParts[i + 1] && uuidRegex.test(pathParts[i + 1])) {
        return pathParts[i + 1];
      }
      if (pathParts[i] === 'tickets' && pathParts[i + 1] && uuidRegex.test(pathParts[i + 1])) {
        return pathParts[i + 1];
      }
    }
    
    return null;
  } catch (error) {
    console.error('Error parsing ticket URL:', error);
    return null;
  }
}

function AppNavigation() {
  const { isAuthenticated, redirectPath, setRedirectPath, clearRedirectPath } = useAuth();
  const segments = useSegments();
  const router = useRouter();
  const navTheme = useAgoraNavTheme();
  const { colorScheme } = useThemeContext();

  useEffect(() => {
    const inAuthGroup = segments[0] === 'auth';

    if (!isAuthenticated && !inAuthGroup) {
      // If we have a redirect path, save it for after login
      const currentPath = router.asRouter?.asPath || '/(tabs)/discover';
      if (!currentPath.startsWith('/auth')) {
        setRedirectPath(currentPath);
      }
      router.replace('/auth');
    } else if (isAuthenticated && inAuthGroup) {
      // Clear the redirect path after successful login
      const pathToRedirect = redirectPath || '/(tabs)/discover';
      clearRedirectPath();
      router.replace(pathToRedirect);
    }
  }, [isAuthenticated, segments, router, redirectPath, setRedirectPath, clearRedirectPath]);

  useEffect(() => {
    // Handle deep links when app is opened from a link
    const handleOpenURL = (event: { url: string }) => {
      const ticketId = getTicketIdFromUrl(event.url);
      const eventId = getEventIdFromUrl(event.url);
      
      if (ticketId) {
        console.log('Deep link: Opening ticket', ticketId);
        router.push(`/ticket/${ticketId}`);
      } else if (eventId) {
        console.log('Deep link: Opening event', eventId);
        router.push(`/event/${eventId}`);
      } else {
        console.log('Deep link: No valid ID found, navigating to discover');
        router.push('/(tabs)/discover');
      }
    };

    // Get initial URL if app was opened via deep link
    Linking.getInitialURL()
      .then((url) => {
        if (url) {
          handleOpenURL({ url });
        }
      })
      .catch((error) => {
        console.error('Error getting initial URL:', error);
      });

    // Listen for new deep links while app is running
    const linkingSubscription = Linking.addEventListener('url', handleOpenURL);

    return () => {
      linkingSubscription.remove();
    };
  }, [router]);

  const headerStyle = useMemo(
    () => ({
      backgroundColor: Colors[colorScheme].background,
    }),
    [colorScheme]
  );

  const headerTintColor = Colors[colorScheme].text;

  return (
    <NavThemeProvider value={navTheme}>
      <AppStatusBar />
      <Stack>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="auth" options={{ headerShown: false }} />
        <Stack.Screen
          name="checkout/index"
          options={{
            presentation: 'modal',
            title: 'Ticket Checkout',
            headerStyle,
            headerTintColor,
            headerShadowVisible: false,
          }}
        />
        <Stack.Screen
          name="checkout/complete"
          options={{
            presentation: 'modal',
            title: 'Purchase Complete',
            headerStyle,
            headerTintColor,
            headerShadowVisible: false,
            gestureEnabled: false,
          }}
        />
        <Stack.Screen
          name="checkout/waiting-room"
          options={{
            presentation: 'modal',
            title: 'Virtual Waiting Room',
            headerStyle,
            headerTintColor,
            headerShadowVisible: false,
          }}
        />
        <Stack.Screen
          name="event/[id]"
          options={{
            presentation: 'modal',
            title: 'Event Details',
            headerStyle,
            headerTintColor,
            headerShadowVisible: false,
          }}
        />
        <Stack.Screen
          name="create-event/index"
          options={{ headerShown: false }}
        />
        <Stack.Screen
          name="create-event/step-1-basics"
          options={{
            title: 'Create Event',
            headerStyle,
            headerTintColor,
            headerShadowVisible: false,
          }}
        />
        <Stack.Screen
          name="create-event/step-2-location"
          options={{
            title: 'Create Event',
            headerStyle,
            headerTintColor,
            headerShadowVisible: false,
          }}
        />
        <Stack.Screen
          name="create-event/step-3-tickets"
          options={{
            title: 'Create Event',
            headerStyle,
            headerTintColor,
            headerShadowVisible: false,
          }}
        />
        <Stack.Screen
          name="create-event/step-4-review"
          options={{
            title: 'Create Event',
            headerStyle,
            headerTintColor,
            headerShadowVisible: false,
          }}
        />
        <Stack.Screen
          name="organizer/staking"
          options={{
            title: 'Organizer Staking',
            headerStyle,
            headerTintColor,
            headerShadowVisible: false,
          }}
        />
        <Stack.Screen
          name="organizer/dashboard"
          options={{
            title: 'Organizer Dashboard',
            headerStyle,
            headerTintColor,
            headerShadowVisible: false,
          }}
        />
        <Stack.Screen
          name="organizer/edit-event/[id]"
          options={{
            title: 'Edit Event',
            headerStyle,
            headerTintColor,
            headerShadowVisible: false,
          }}
        />
        <Stack.Screen
          name="organizer/qrScanner"
          options={{
            title: 'Gate Scanner',
            headerStyle,
            headerTintColor,
            headerShadowVisible: false,
          }}
        />
        <Stack.Screen
          name="help/document"
          options={{
            title: 'Policy & Help',
            headerStyle,
            headerTintColor,
            headerShadowVisible: false,
          }}
        />
        <Stack.Screen
          name="settings/index"
          options={{
            title: 'Settings',
            headerStyle,
            headerTintColor,
            headerShadowVisible: false,
          }}
        />
        <Stack.Screen name="+not-found" options={{ title: 'Not Found' }} />
      </Stack>
      <OfflineFallbackScreen />
    </NavThemeProvider>
  );
}

export default function RootLayout() {
  const [loaded] = useFonts({
    /* eslint-disable-next-line @typescript-eslint/no-require-imports */
    SpaceMono: require('../assets/fonts/SpaceMono-Regular.ttf'),
  });

  useEffect(() => {
    if (loaded) {
      SplashScreen.hideAsync();
    }
  }, [loaded]);

  if (!loaded) {
    return null;
  }

  return (
    <ErrorBoundary>
      <ThemeProvider>
        <AppNavigation />
      </ThemeProvider>
    </ErrorBoundary>
  );
}
