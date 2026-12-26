import { NextResponse } from "next/server";
import { cookies } from "next/headers";

const BACKEND_URL = process.env.BACKEND_URL || "http://localhost:3001";

export async function GET() {
  try {
    const cookieHeader = (await cookies()).toString();
    const res = await fetch(`${BACKEND_URL}/api/v1/affiliates/me`, {
      headers: cookieHeader ? { cookie: cookieHeader } : undefined,
      cache: "no-store",
    });

    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }

    if (res.status === 404) {
      // No affiliate record / no metrics yet.
      return NextResponse.json({ metrics: null, recentReferrals: [] });
    }

    if (!res.ok) {
      return NextResponse.json(
        { error: (data && (data.message || data.error)) || "Failed to load affiliate metrics" },
        { status: res.status }
      );
    }

    return NextResponse.json(data?.data ?? data ?? { metrics: null, recentReferrals: [] });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to load affiliate metrics" },
      { status: 502 }
    );
  }
}
