"use client";

import { Navbar } from "@/components/layout/navbar";
import { Footer } from "@/components/layout/footer";
import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { EmptyState } from "@/components/ui/empty-state";
import { toast } from "sonner";

// ---------------------------------------------------------------------------
// Types (must stay in sync with NotificationDropdown)
// ---------------------------------------------------------------------------

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  createdAt: string;
  read: boolean;
  href?: string;
}

// ---------------------------------------------------------------------------
// API helpers (exported for tests)
// ---------------------------------------------------------------------------

export function parseNotifications(value: unknown): NotificationItem[] {
  if (
    typeof value !== "object" ||
    value === null ||
    !("notifications" in value) ||
    !Array.isArray((value as Record<string, unknown>).notifications)
  ) {
    throw new Error("Notifications response has an invalid format.");
  }

  return ((value as Record<string, unknown>).notifications as unknown[]).map((item: unknown) => {
    if (
      typeof item !== "object" ||
      item === null ||
      typeof (item as Record<string, unknown>).id !== "string" ||
      typeof (item as Record<string, unknown>).title !== "string" ||
      typeof (item as Record<string, unknown>).message !== "string" ||
      typeof (item as Record<string, unknown>).createdAt !== "string" ||
      typeof (item as Record<string, unknown>).read !== "boolean"
    ) {
      throw new Error("A notification has an invalid format.");
    }
    const rec = item as Record<string, unknown>;
    const href = rec.href;
    if (href !== undefined && typeof href !== "string") {
      throw new Error("A notification has an invalid link.");
    }
    return {
      id: rec.id as string,
      title: rec.title as string,
      message: rec.message as string,
      createdAt: rec.createdAt as string,
      read: rec.read as boolean,
      href: href as string | undefined,
    };
  });
}

// ---------------------------------------------------------------------------
// Page component
// ---------------------------------------------------------------------------

export default function NotificationsPage() {
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [markingId, setMarkingId] = useState<string | null>(null);

  const unreadCount = notifications.filter((n) => !n.read).length;

  // ── Fetch ─────────────────────────────────────────────────────────────────

  const refreshNotifications = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch("/api/v1/notifications", {
        credentials: "same-origin",
        cache: "no-store",
        signal,
      });
      if (!res.ok) throw new Error(`Request failed (${res.status}).`);
      const data: unknown = await res.json();
      setNotifications(parseNotifications(data));
      setError(null);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      console.error("Unable to load notifications:", err);
      setError("Notifications could not be loaded. Please try again.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void refreshNotifications(controller.signal);
    return () => controller.abort();
  }, [refreshNotifications]);

  // ── Mark one as read ──────────────────────────────────────────────────────

  const markAsRead = useCallback(
    async (id: string) => {
      if (markingId) return;
      const notification = notifications.find((n) => n.id === id);
      if (!notification || notification.read) return;

      setMarkingId(id);
      setError(null);
      try {
        const res = await fetch(
          `/api/v1/notifications/${encodeURIComponent(id)}/read`,
          { method: "PATCH", credentials: "same-origin" },
        );
        if (!res.ok) throw new Error(`Mark-read failed (${res.status}).`);
        setNotifications((prev) =>
          prev.map((n) => (n.id === id ? { ...n, read: true } : n)),
        );
      } catch (err) {
        console.error("Unable to mark notification as read:", err);
        setError("Could not mark that notification as read.");
      } finally {
        setMarkingId(null);
      }
    },
    [markingId, notifications],
  );

  // ── Mark all as read ──────────────────────────────────────────────────────

  const markAllAsRead = useCallback(async () => {
    if (unreadCount === 0) return;
    const unread = notifications.filter((n) => !n.read);
    // Optimistic update.
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    try {
      await Promise.all(
        unread.map((n) =>
          fetch(`/api/v1/notifications/${encodeURIComponent(n.id)}/read`, {
            method: "PATCH",
            credentials: "same-origin",
          }),
        ),
      );
      toast.success("All notifications marked as read");
    } catch (err) {
      console.error("Unable to mark all as read:", err);
      // Roll back optimistic update.
      setNotifications((prev) =>
        prev.map((n) => {
          const wasUnread = unread.some((u) => u.id === n.id);
          return wasUnread ? { ...n, read: false } : n;
        }),
      );
      setError("Could not mark all notifications as read.");
    }
  }, [notifications, unreadCount]);

  // ── Clear all ─────────────────────────────────────────────────────────────

  const clearNotifications = useCallback(async () => {
    const snapshot = notifications;
    setNotifications([]);
    try {
      await fetch("/api/v1/notifications", {
        method: "DELETE",
        credentials: "same-origin",
      });
    } catch (err) {
      console.error("Unable to clear notifications:", err);
      setNotifications(snapshot);
      setError("Could not clear notifications.");
    }
  }, [notifications]);

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <main className="flex flex-col min-h-screen bg-base">
      <Navbar />
      <div className="flex-1 w-full max-w-[800px] mx-auto px-4 py-12 md:py-20">

        <div className="flex items-center justify-between mb-8">
          <div className="flex items-center gap-3">
            <h1 className="text-4xl font-extrabold italic text-ink-deep">Notifications</h1>
            {unreadCount > 0 && (
              <span className="inline-flex items-center justify-center px-2.5 py-0.5 rounded-full text-sm font-bold bg-[#FDDA23] text-black border-2 border-black">
                {unreadCount}
              </span>
            )}
          </div>
          {notifications.length > 0 && (
            <div className="flex gap-4 items-center">
              <button
                type="button"
                onClick={() => void markAllAsRead()}
                disabled={unreadCount === 0 || markingId !== null}
                aria-label="Mark all notifications as read"
                className="text-sm font-semibold text-ink-deep hover:underline disabled:opacity-50 disabled:cursor-not-allowed disabled:no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FDDA23] rounded-md px-1 py-0.5"
              >
                Mark all as read
              </button>
              <button
                type="button"
                onClick={() => void clearNotifications()}
                className="text-sm font-semibold text-error hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FDDA23] rounded-md px-1 py-0.5"
              >
                Clear all
              </button>
            </div>
          )}
        </div>

        {/* Error banner */}
        {error && (
          <p role="alert" className="mb-6 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </p>
        )}

        {/* Loading skeleton */}
        {isLoading ? (
          <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading notifications">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="flex gap-4 p-6 rounded-2xl border-2 border-black bg-white animate-pulse shadow-[-4px_4px_0_rgba(0,0,0,1)]"
              >
                <div className="w-12 h-12 shrink-0 rounded-full bg-gray-200" />
                <div className="flex-1 space-y-3">
                  <div className="h-4 w-1/3 rounded bg-gray-200" />
                  <div className="h-3 w-2/3 rounded bg-gray-200" />
                </div>
              </div>
            ))}
          </div>
        ) : notifications.length > 0 ? (
          <div className="flex flex-col gap-4">
            {notifications.map((notification) => (
              <div
                key={notification.id}
                className={`flex gap-4 p-6 rounded-2xl border-2 border-black transition-all ${
                  notification.read
                    ? "bg-white shadow-[-4px_4px_0_rgba(0,0,0,1)] opacity-70"
                    : "bg-surface shadow-[-6px_6px_0_rgba(0,0,0,1)] hover:-translate-y-1"
                }`}
              >
                <div className="w-12 h-12 shrink-0 bg-white rounded-full flex items-center justify-center border-2 border-black">
                  <Image
                    src="/icons/notification.svg"
                    alt=""
                    width={24}
                    height={24}
                  />
                </div>
                <div className="flex-1">
                  <div className="flex justify-between items-start mb-1">
                    <h3 className="font-bold text-lg text-ink-deep">{notification.title}</h3>
                    <div className="flex items-center gap-2">
                      <time
                        dateTime={notification.createdAt}
                        className="text-xs font-semibold text-gray-500 whitespace-nowrap"
                      >
                        {new Date(notification.createdAt).toLocaleString()}
                      </time>
                      {!notification.read && (
                        <button
                          type="button"
                          disabled={markingId !== null}
                          onClick={() => void markAsRead(notification.id)}
                          aria-label="Mark as read"
                          className="text-xs font-semibold text-ink-deep underline hover:no-underline disabled:opacity-50"
                        >
                          Mark read
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="text-ink-deep/80 mb-3">{notification.message}</p>
                  {notification.href && (
                    <Link href={notification.href}>
                      <span className="text-sm font-bold underline hover:text-accent transition-colors">
                        View details
                      </span>
                    </Link>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="flex min-h-[45vh] items-center justify-center">
            <div className="w-full max-w-lg">
              <EmptyState
                title="No notifications yet"
                description="Ticket purchases, event reminders, and organizer updates will appear here."
                ctaLabel="Discover events"
                ctaLink="/discover"
              />
            </div>
          </div>
        )}

      </div>
      <Footer />
    </main>
  );
}
