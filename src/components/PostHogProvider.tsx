'use client';

import type { PostHog } from 'posthog-js';
import { useEffect } from 'react';
import { analyticsStarted, trackStoryLinks } from '@/lib/analytics';
import { scrubUrls } from '@/lib/analytics-scrub';
import { createAuthBrowserClient } from '@/lib/supabase';

// iOS Navigator extension for standalone detection
interface IOSNavigator extends Navigator {
  standalone?: boolean;
}

// Detect if running as installed PWA
function isPWA(): boolean {
  if (typeof window === 'undefined') return false;
  
  // Check display-mode media query (works on Android + desktop)
  const displayMode = window.matchMedia('(display-mode: standalone)').matches;
  
  // Check iOS standalone mode
  const iosStandalone = (window.navigator as IOSNavigator).standalone === true;
  
  // Check if launched from TWA (Trusted Web Activity)
  const referrer = document.referrer.includes('android-app://');
  
  return displayMode || iosStandalone || referrer;
}

function start(posthog: PostHog, key: string) {
  posthog.init(key, {
    api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST || 'https://us.i.posthog.com',
    person_profiles: 'identified_only',
    // Also counts moves between pages, which load no new document.
    capture_pageview: 'history_change',
    capture_pageleave: true,
    autocapture: true,
    before_send: (event) => scrubUrls(event),
  });

  // Register PWA status as a super property (attached to all events)
  const pwaStatus = isPWA();
  posthog.register({
    is_pwa: pwaStatus,
    app_mode: pwaStatus ? 'pwa' : 'browser',
  });

  // Track PWA launch as distinct event (first time only per session)
  if (pwaStatus && !sessionStorage.getItem('pwa_launch_tracked')) {
    posthog.capture('pwa_launched');
    sessionStorage.setItem('pwa_launch_tracked', 'true');
  }

  analyticsStarted(posthog);

  // Tie events to the account from the moment it signs in, and stop when it
  // signs out, so the next person on this browser is someone else.
  const { data } = createAuthBrowserClient().auth.onAuthStateChange((event, session) => {
    if (session?.user) posthog.identify(session.user.id, { email: session.user.email });
    else if (event === 'SIGNED_OUT') posthog.reset();
  });
  return () => data.subscription.unsubscribe();
}

export function PostHogProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
    if (!key) return;

    let left = false;
    let stopAuth: (() => void) | undefined;
    const stopStoryLinks = trackStoryLinks();

    // Loaded once the page is up, in its own file: it is about 120 kB, and
    // nobody should wait for it to read the news.
    import('posthog-js')
      .then(({ default: posthog }) => {
        if (!left) stopAuth = start(posthog, key);
      })
      .catch(() => {
        /* the site works without analytics */
      });

    return () => {
      left = true;
      stopStoryLinks();
      stopAuth?.();
    };
  }, []);

  // Always render children directly - no conditional wrapper
  // PostHog runs via autocapture, no React context needed for basic tracking
  return <>{children}</>;
}
