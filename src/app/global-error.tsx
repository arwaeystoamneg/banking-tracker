"use client";

import { useEffect } from "react";

/** The whole app crashed. Replaces the root layout, so it carries its own page and styles. */
export default function GlobalError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  const button = { height: 48, padding: "0 20px", borderRadius: 12, border: "1px solid #333", background: "#1a1a1d", color: "#fafafa", fontSize: 15 };
  return (
    <html lang="en">
      <body style={{ margin: 0, padding: 24, background: "#0a0a0b", color: "#fafafa", fontFamily: "system-ui, sans-serif" }}>
        <title>Something went wrong</title>
        <h1 style={{ fontSize: 20 }}>The app hit a problem</h1>
        <p style={{ color: "#a1a1aa", fontSize: 14 }}>Anything you saved is still on this phone and will sync once the app opens again.</p>
        <button type="button" onClick={() => retry()} style={button}>
          Try again
        </button>{" "}
        <button type="button" onClick={() => window.location.reload()} style={button}>
          Reopen the app
        </button>
      </body>
    </html>
  );
}
