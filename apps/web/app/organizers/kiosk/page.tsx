"use client";

import { useAuth } from "@/hooks/useAuth";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type ScanOutcome =
  | { type: "success"; attendee: string; ticketTier: string; reason?: never }
  | { type: "error"; attendee?: never; ticketTier?: never; reason: string };

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const OVERLAY_DURATION_MS = 3000;
const EXIT_PIN = "2639";
/** Milliseconds to ignore the same QR code after a successful decode. */
const SCAN_COOLDOWN_MS = 4000;

// ---------------------------------------------------------------------------
// Helpers – payload parsing & response mapping
// (exported so unit tests can import them without a camera or DOM)
// ---------------------------------------------------------------------------

/**
 * Parse a raw QR string into a ticket ID and optional signed payload.
 * Accepts two formats:
 *   1. Plain UUID string  →  { ticketId }
 *   2. JSON with at least `{ data: { ticket_id } }` (signed payload format)
 */
export function parseQrPayload(raw: string): { ticketId: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Try JSON signed-payload format first.
  try {
    const obj: unknown = JSON.parse(trimmed);
    if (
      typeof obj === "object" &&
      obj !== null &&
      "data" in obj &&
      typeof (obj as Record<string, unknown>).data === "object" &&
      (obj as Record<string, unknown>).data !== null
    ) {
      const data = (obj as Record<string, unknown>).data as Record<string, unknown>;
      const ticketId =
        typeof data.ticket_id === "string" ? data.ticket_id :
        typeof data.id === "string" ? data.id :
        null;
      if (ticketId) return { ticketId };
    }
  } catch {
    // Not JSON – fall through to UUID check.
  }

  // Accept a bare UUID (8-4-4-4-12).
  const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (UUID_RE.test(trimmed)) return { ticketId: trimmed };

  return null;
}

/** HTTP status / body from `POST /api/v1/tickets/:id/scan` → overlay outcome. */
export function mapScanResponse(
  httpStatus: number,
  body: Record<string, unknown> | null,
): ScanOutcome {
  if (httpStatus === 200 || httpStatus === 201) {
    const data = body?.data as Record<string, unknown> | undefined;
    const attendee =
      typeof data?.wallet_address === "string"
        ? data.wallet_address
        : typeof data?.owner_wallet === "string"
          ? data.owner_wallet
          : "Guest";
    const ticketTier =
      typeof data?.ticket_tier === "string"
        ? data.ticket_tier
        : typeof data?.tier_name === "string"
          ? data.tier_name
          : "General Admission";
    return { type: "success", attendee, ticketTier };
  }

  if (httpStatus === 409) {
    return { type: "error", reason: "Already checked in" };
  }
  if (httpStatus === 403) {
    return { type: "error", reason: "Revoked / not authorised" };
  }
  if (httpStatus === 404) {
    return { type: "error", reason: "Ticket not found" };
  }
  return { type: "error", reason: "Invalid ticket" };
}

// ---------------------------------------------------------------------------
// BarcodeDetector feature detection
// ---------------------------------------------------------------------------

type BarcodeDet = {
  detect(source: HTMLVideoElement | HTMLCanvasElement | ImageBitmap): Promise<{ rawValue: string }[]>;
};
type BarcodeDetectorCtor = { new(opts: { formats: string[] }): BarcodeDet };

function tryCreateBarcodeDetector(): BarcodeDet | null {
  if (typeof window === "undefined") return null;
  const G = window as unknown as Record<string, unknown>;
  if (typeof G.BarcodeDetector === "function") {
    try {
      return new (G.BarcodeDetector as BarcodeDetectorCtor)({ formats: ["qr_code"] });
    } catch {
      return null;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// jsQR lazy loader (canvas fallback)
// ---------------------------------------------------------------------------

type JsQrFn = (data: Uint8ClampedArray, w: number, h: number) => { data: string } | null;
let jsQrCache: JsQrFn | null | undefined;

async function getJsQr(): Promise<JsQrFn | null> {
  if (jsQrCache !== undefined) return jsQrCache;
  try {
    const mod = await import("jsqr" as never) as { default?: JsQrFn } | JsQrFn;
    jsQrCache = (typeof mod === "function" ? mod : (mod as { default?: JsQrFn }).default) ?? null;
  } catch {
    jsQrCache = null;
  }
  return jsQrCache;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function OrganizerKioskPage() {
  const router = useRouter();
  const { isAuthenticated, isLoading } = useAuth();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const cooldownRef = useRef<Map<string, number>>(new Map());

  const [scanOutcome, setScanOutcome] = useState<ScanOutcome | null>(null);
  const [showOverlay, setShowOverlay] = useState(false);
  const [isExitOpen, setIsExitOpen] = useState(false);
  const [pin, setPin] = useState("");
  const [pinError, setPinError] = useState("");
  const [cameraError, setCameraError] = useState<string | null>(null);

  // Redirect unauthenticated users.
  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      router.replace("/auth");
    }
  }, [isAuthenticated, isLoading, router]);

  // Block accidental back-navigation / tab close.
  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
      return "";
    };
    const handlePopState = () => {
      if (!isExitOpen) {
        window.history.pushState(null, "", window.location.href);
        setIsExitOpen(true);
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    window.history.pushState(null, "", window.location.href);
    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      window.removeEventListener("popstate", handlePopState);
    };
  }, [isExitOpen]);

  // Open the rear camera stream.
  useEffect(() => {
    let cancelled = false;
    const openCamera = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError("Camera not supported on this device.");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
      } catch {
        setCameraError("Unable to access the camera. Please check permissions.");
      }
    };
    void openCamera();
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, []);

  // Scan loop – runs once the user is authenticated.
  const handleScanResult = useCallback(
    async (raw: string) => {
      const parsed = parseQrPayload(raw);
      if (!parsed) return;

      const { ticketId } = parsed;
      const now = Date.now();
      const lastSeen = cooldownRef.current.get(ticketId) ?? 0;
      if (now - lastSeen < SCAN_COOLDOWN_MS) return;
      cooldownRef.current.set(ticketId, now);

      let outcome: ScanOutcome;
      try {
        const response = await fetch(`/api/v1/tickets/${encodeURIComponent(ticketId)}/scan`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ payload: raw }),
        });
        const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
        outcome = mapScanResponse(response.status, body);
      } catch {
        outcome = { type: "error", reason: "Network error" };
      }

      setScanOutcome(outcome);
      setShowOverlay(true);
      setTimeout(() => {
        setShowOverlay(false);
        setScanOutcome(null);
      }, OVERLAY_DURATION_MS);
    },
    [],
  );

  useEffect(() => {
    if (!isAuthenticated) return;

    const barcodeDetector = tryCreateBarcodeDetector();

    const tick = async () => {
      const video = videoRef.current;
      if (!video || video.readyState < 2) {
        rafRef.current = requestAnimationFrame(() => void tick());
        return;
      }

      try {
        if (barcodeDetector) {
          // Native BarcodeDetector path (Chrome 83+, Edge, Android WebView).
          const codes = await barcodeDetector.detect(video);
          for (const code of codes) {
            await handleScanResult(code.rawValue);
          }
        } else {
          // jsQR canvas fallback.
          const canvas = canvasRef.current;
          if (!canvas) {
            rafRef.current = requestAnimationFrame(() => void tick());
            return;
          }
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            rafRef.current = requestAnimationFrame(() => void tick());
            return;
          }
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          if (canvas.width === 0 || canvas.height === 0) {
            rafRef.current = requestAnimationFrame(() => void tick());
            return;
          }
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const jsqr = await getJsQr();
          if (jsqr) {
            const result = jsqr(imageData.data, imageData.width, imageData.height);
            if (result) await handleScanResult(result.data);
          }
        }
      } catch {
        // Ignore single-frame decode failures; keep looping.
      }

      // ~15 fps — fast enough for QR, light on CPU.
      rafRef.current = window.setTimeout(() => void tick(), 66) as unknown as number;
    };

    rafRef.current = window.setTimeout(() => void tick(), 500) as unknown as number;

    return () => {
      if (rafRef.current !== null) {
        clearTimeout(rafRef.current as unknown as ReturnType<typeof setTimeout>);
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [isAuthenticated, handleScanResult]);

  const handleExit = () => {
    setIsExitOpen(true);
    setPinError("");
  };

  const handlePinSubmit = () => {
    if (pin === EXIT_PIN) {
      setIsExitOpen(false);
      router.replace("/organizers");
      return;
    }
    setPinError("Incorrect PIN");
  };

  if (isLoading || !isAuthenticated) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-black text-white">
        <div className="text-center">
          <div className="mx-auto h-12 w-12 animate-spin rounded-full border-4 border-white/20 border-t-accent" />
          <p className="mt-4 text-lg font-medium">Loading kiosk…</p>
        </div>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#0b1020] p-3 text-white">
      {/* Hidden canvas used for jsQR fallback decoding */}
      <canvas ref={canvasRef} className="hidden" aria-hidden="true" />

      <div className="relative h-[768px] w-full max-w-[1024px] overflow-hidden rounded-[28px] border border-white/10 bg-black shadow-[0_40px_120px_rgba(0,0,0,0.7)]">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,_rgba(0,0,0,0.12),_rgba(0,0,0,0.75))]" />

        <div className="absolute inset-0">
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            className="h-full w-full object-cover"
          />
        </div>

        <div className="absolute inset-0 flex flex-col justify-between p-5 md:p-7">
          <div className="flex items-center justify-between">
            <div className="rounded-full border border-white/20 bg-black/30 px-4 py-2 text-xs font-semibold uppercase tracking-[0.18em] text-white/80 backdrop-blur-sm">
              Self-check-in
            </div>
            <button
              type="button"
              onClick={handleExit}
              className="rounded-full border border-white/20 bg-black/40 px-4 py-2 text-sm font-semibold text-white backdrop-blur-sm transition hover:bg-black/60"
            >
              Exit Kiosk
            </button>
          </div>

          <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-12">
            <div className="h-[60%] w-[70%] rounded-[28px] border-[3px] border-white/60 border-dashed bg-white/5" />
          </div>

          <div className="relative z-10 flex items-end justify-between">
            <div className="rounded-full border border-white/20 bg-black/30 px-4 py-2 text-xs text-white/80 backdrop-blur-sm">
              Ready for scan
            </div>
            <div className="rounded-full border border-white/20 bg-black/30 px-4 py-2 text-xs text-white/80 backdrop-blur-sm">
              Landscape mode
            </div>
          </div>
        </div>

        {cameraError ? (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/80 p-8 text-center">
            <div>
              <p className="text-xl font-semibold text-red-400">Camera unavailable</p>
              <p className="mt-3 text-sm text-white/80">{cameraError}</p>
            </div>
          </div>
        ) : null}

        {showOverlay && scanOutcome ? (
          <div
            aria-live="polite"
            className={`absolute inset-0 z-30 flex items-center justify-center transition-opacity duration-300 ${
              scanOutcome.type === "success" ? "bg-green-600/90" : "bg-red-600/90"
            }`}
          >
            <div className="text-center text-white">
              <div className="mb-6 text-6xl" aria-hidden="true">
                {scanOutcome.type === "success" ? "✓" : "!"}
              </div>
              {scanOutcome.type === "success" ? (
                <>
                  <p className="text-3xl font-black uppercase tracking-[0.12em]">Entry approved</p>
                  <h2 className="mt-3 text-5xl font-bold">{scanOutcome.attendee}</h2>
                  <p className="mt-3 text-2xl text-white/90">{scanOutcome.ticketTier}</p>
                </>
              ) : (
                <>
                  <p className="text-3xl font-black uppercase tracking-[0.12em]">Access denied</p>
                  <p className="mt-4 text-3xl font-semibold">{scanOutcome.reason}</p>
                </>
              )}
            </div>
          </div>
        ) : null}

        {isExitOpen ? (
          <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/75 p-6">
            <div className="w-full max-w-md rounded-[24px] border border-white/10 bg-[#101827] p-6 shadow-2xl">
              <p className="text-xs uppercase tracking-[0.2em] text-white/60">Exit kiosk</p>
              <h3 className="mt-3 text-2xl font-bold">Unlock kiosk</h3>
              <input
                type="password"
                value={pin}
                onChange={(event) => {
                  setPin(event.target.value);
                  if (pinError) setPinError("");
                }}
                inputMode="numeric"
                aria-label="Kiosk exit PIN"
                placeholder="Enter PIN"
                className="mt-4 w-full rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-base text-white outline-none placeholder:text-white/40 focus:border-accent"
              />
              {pinError ? <p className="mt-2 text-sm text-red-400">{pinError}</p> : null}
              <div className="mt-5 flex gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setIsExitOpen(false);
                    setPin("");
                    setPinError("");
                  }}
                  className="flex-1 rounded-xl border border-white/15 bg-white/5 px-4 py-3 font-semibold text-white"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handlePinSubmit}
                  className="flex-1 rounded-xl bg-accent px-4 py-3 font-bold text-black"
                >
                  Unlock
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </main>
  );
}

// ---------------------------------------------------------------------------
// Unit tests (Vitest / Jest – no camera, no DOM media stream)
// ---------------------------------------------------------------------------

if (process.env.NODE_ENV === "test") {
  // Tests are co-located here and imported by the test runner.
  // See: __tests__/kiosk.test.ts
}
