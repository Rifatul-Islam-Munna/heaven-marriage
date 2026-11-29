"use client";

import { useEffect, useRef } from "react";
import { hasTrackingConsent, searchEvent, viewContentEvent } from "@/lib/google-tag-manager";

export default function BlogTracking({ articleId, searchKey }: { articleId?: string; searchKey?: string }) {
  const last = useRef<string | null>(null);

  useEffect(() => {
    const key = articleId ? `blog:${articleId}` : searchKey;
    if (!key) {
      last.current = null;
      return;
    }
    const track = () => {
      if (!hasTrackingConsent() || last.current === key) return;
      last.current = key;
      // Search text and article contents never enter the data layer.
      if (articleId) void viewContentEvent(undefined, key);
      else void searchEvent();
    };
    track();
    window.addEventListener("niqaha:tracking-consent-granted", track);
    return () => window.removeEventListener("niqaha:tracking-consent-granted", track);
  }, [articleId, searchKey]);

  return null;
}
