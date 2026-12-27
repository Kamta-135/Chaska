"use client";

export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", display: "flex", minHeight: "100dvh", alignItems: "center", justifyContent: "center", textAlign: "center", padding: 24 }}>
        <div>
          <h1>Chaska hit a snag</h1>
          <p style={{ color: "#666" }}>Please reload the page.</p>
          <button onClick={reset} style={{ padding: "10px 18px", borderRadius: 8, border: 0, background: "#5b2a9e", color: "#fff", fontWeight: 600 }}>
            Reload
          </button>
        </div>
      </body>
    </html>
  );
}
