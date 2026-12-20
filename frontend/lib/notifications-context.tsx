"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { captureMessage } from "@sentry/nextjs";
import type { Notification, NotificationEvent, NotificationPreferences, JobStatus } from "@/lib/types";

const STORAGE_KEY = "stellarwork:notifications";
const PREFS_KEY = "stellarwork:notif-prefs";
const POLL_INTERVAL = 30000;

type NotificationContextValue = {
  notifications: Notification[];
  unreadCount: number;
  persistenceUnavailable: boolean;
  addNotification: (event: NotificationEvent, jobId: number, message: string) => void;
  markAsSeen: (id: string) => void;
  markAllAsSeen: () => void;
  preferences: NotificationPreferences;
  setPreference: (event: NotificationEvent, enabled: boolean) => void;
  clearNotifications: () => void;
};

const DEFAULT_PREFS: NotificationPreferences = {
  job_accepted: true,
  work_submitted: true,
  work_approved: true,
  job_cancelled: true,
  dispute_raised: true,
  dispute_resolved: true,
};

const NotificationContext = createContext<NotificationContextValue | null>(null);

function isValidNotification(v: unknown): v is Notification {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const n = v as Record<string, unknown>;
  return (
    typeof n.id === "string" &&
    typeof n.event === "string" &&
    typeof n.jobId === "number" &&
    typeof n.message === "string" &&
    typeof n.timestamp === "number" &&
    typeof n.seen === "boolean"
  );
}

function loadStored<T>(key: string, fallback: T, parse: (value: unknown) => T): {
  value: T; failed: boolean;
} {
  try {
    const raw = localStorage.getItem(key);
    return { value: raw === null ? fallback : parse(JSON.parse(raw)), failed: false };
  } catch {
    return { value: fallback, failed: true };
  }
}

function readNotifications(parsed: unknown): Notification[] {
  if (!Array.isArray(parsed) || !parsed.every(isValidNotification)) {
    throw new Error("Invalid saved notifications");
  }
  return parsed;
}

function readPreferences(parsed: unknown): NotificationPreferences {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Invalid saved notification preferences");
  }
  const preferences = { ...DEFAULT_PREFS };
  for (const key of Object.keys(preferences) as NotificationEvent[]) {
    const value = (parsed as Record<string, unknown>)[key];
    if (value === undefined) continue;
    if (typeof value !== "boolean") throw new Error("Invalid saved notification preference");
    preferences[key] = value;
  }
  return preferences;
}

function saveStored<T>(key: string, value: T): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

const EVENT_LABELS: Record<NotificationEvent, string> = {
  job_accepted: "Job Accepted",
  work_submitted: "Work Submitted",
  work_approved: "Work Approved",
  job_cancelled: "Job Cancelled",
  dispute_raised: "Dispute Raised",
  dispute_resolved: "Dispute Resolved",
};

export function getEventLabel(event: NotificationEvent): string {
  return EVENT_LABELS[event];
}

export const STATUS_TO_EVENT: Record<JobStatus, NotificationEvent | null> = {
  Open: null,
  InProgress: "job_accepted",
  SubmittedForReview: "work_submitted",
  Completed: "work_approved",
  Cancelled: "job_cancelled",
  Disputed: "dispute_raised",
};

export function NotificationProvider({ children }: { children: ReactNode }) {
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [preferences, setPreferences] = useState<NotificationPreferences>(DEFAULT_PREFS);
  const [notificationsUnavailable, setNotificationsUnavailable] = useState(false);
  const [preferencesUnavailable, setPreferencesUnavailable] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const lastNotes = useRef<Notification[] | null>(null);
  const lastPrefs = useRef<NotificationPreferences | null>(null);
  const reported = useRef(false);
  const persistenceUnavailable = notificationsUnavailable || preferencesUnavailable;
  const [trackedJobs, setTrackedJobs] = useState<Map<number, JobStatus>>(new Map());
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const prevTrackedRef = useRef<string>("");

  useEffect(() => {
    const notes = loadStored<Notification[]>(STORAGE_KEY, [], readNotifications);
    const prefs = loadStored(PREFS_KEY, DEFAULT_PREFS, readPreferences);
    // Initial state is not a user edit; never overwrite storage during hydration.
    lastNotes.current = notes.value;
    lastPrefs.current = prefs.value;
    // Browser storage is deliberately read after mount to preserve the SSR snapshot.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNotifications(notes.value);
    setPreferences(prefs.value);
    setNotificationsUnavailable(notes.failed);
    setPreferencesUnavailable(prefs.failed);
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated || lastNotes.current === notifications) return;
    lastNotes.current = notifications;
    const failed = !saveStored(STORAGE_KEY, notifications);
    queueMicrotask(() => setNotificationsUnavailable(failed));
  }, [hydrated, notifications]);

  useEffect(() => {
    if (!hydrated || lastPrefs.current === preferences) return;
    lastPrefs.current = preferences;
    const failed = !saveStored(PREFS_KEY, preferences);
    queueMicrotask(() => setPreferencesUnavailable(failed));
  }, [hydrated, preferences]);

  useEffect(() => {
    if (persistenceUnavailable && !reported.current) {
      reported.current = true;
      // Do not include storage values, addresses, notification text, or browser errors.
      captureMessage("Notification persistence unavailable", "warning");
    }
  }, [persistenceUnavailable]);

  const addNotification = useCallback(
    (event: NotificationEvent, jobId: number, message: string) => {
      if (!preferences[event]) return;
      const notification: Notification = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        event,
        jobId,
        message,
        timestamp: Date.now(),
        seen: false,
      };
      setNotifications((prev) => [notification, ...prev].slice(0, 100));
    },
    [preferences],
  );

  useEffect(() => {
    const trackedStr = JSON.stringify(Array.from(trackedJobs.entries()));
    if (trackedStr === prevTrackedRef.current) return;
    prevTrackedRef.current = trackedStr;

    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }

    if (trackedJobs.size === 0) return;

    pollRef.current = setInterval(async () => {
      try {
        const { getJob } = await import("@/lib/contract");
        for (const [jobId, prevStatus] of trackedJobs.entries()) {
          const job = await getJob(String(jobId));
          if (job && job.status !== prevStatus) {
            const event = STATUS_TO_EVENT[job.status];
            if (event && preferences[event]) {
              addNotification(event, jobId, job.status);
            }
            setTrackedJobs((prev) => {
              const next = new Map(prev);
              next.set(jobId, job.status);
              return next;
            });
          }
        }
      } catch {
        // Silently handle poll errors
      }
    }, POLL_INTERVAL);

    return () => {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [trackedJobs, preferences, addNotification]);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.seen).length,
    [notifications],
  );

  const markAsSeen = useCallback((id: string) => {
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, seen: true } : n)),
    );
  }, []);

  const markAllAsSeen = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, seen: true })));
  }, []);

  const setPreference = useCallback(
    (event: NotificationEvent, enabled: boolean) => {
      setPreferences((prev) => ({ ...prev, [event]: enabled }));
    },
    [],
  );

  const clearNotifications = useCallback(() => {
    setNotifications([]);
  }, []);

  const trackJob = useCallback((jobId: number, status: JobStatus) => {
    setTrackedJobs((prev) => {
      if (prev.get(jobId) === status) return prev;
      const next = new Map(prev);
      next.set(jobId, status);
      return next;
    });
  }, []);

  const untrackJob = useCallback((jobId: number) => {
    setTrackedJobs((prev) => {
      if (!prev.has(jobId)) return prev;
      const next = new Map(prev);
      next.delete(jobId);
      return next;
    });
  }, []);

  const value = useMemo(
    () => ({
      notifications,
      unreadCount,
      persistenceUnavailable,
      addNotification,
      markAsSeen,
      markAllAsSeen,
      preferences,
      setPreference,
      clearNotifications,
      trackJob,
      untrackJob,
    }),
    [
      notifications,
      unreadCount,
      persistenceUnavailable,
      addNotification,
      markAsSeen,
      markAllAsSeen,
      preferences,
      setPreference,
      clearNotifications,
      trackJob,
      untrackJob,
    ],
  );

  return (
    <NotificationContext.Provider value={value}>
      {children}
    </NotificationContext.Provider>
  );
}

export function useNotifications() {
  const context = useContext(NotificationContext);
  if (!context) {
    throw new Error("useNotifications must be used within a NotificationProvider");
  }
  return context;
}
