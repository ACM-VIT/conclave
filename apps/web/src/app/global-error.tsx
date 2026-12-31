"use client";

import { useEffect, useRef, type CSSProperties } from "react";
import { telemetry } from "./lib/telemetry";

const FONT = '"PolySans Trial", system-ui, sans-serif';

const page: CSSProperties = {
  margin: 0,
  boxSizing: "border-box",
  minHeight: "100dvh",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "80px 16px",
  background: "#0a0a0b",
  color: "#fafafa",
  colorScheme: "dark",
  fontFamily: FONT,
};

const card: CSSProperties = {
  boxSizing: "border-box",
  width: "100%",
  maxWidth: 420,
  padding: 32,
  border: "1px solid rgba(255, 255, 255, 0.1)",
  borderRadius: 16,
  background: "#0e0e10",
};

const button: CSSProperties = {
  boxSizing: "border-box",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  width: "100%",
  height: 48,
  border: "1px solid rgba(255, 255, 255, 0.1)",
  borderRadius: 12,
  background: "#18181a",
  color: "#fafafa",
  font: `500 15px ${FONT}`,
  textDecoration: "none",
  cursor: "pointer",
};

export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  useEffect(() => {
    console.error("[GlobalError]", error);
    telemetry.captureException(error, {
      source: "react_error_boundary",
      boundary: "root",
      digest: error.digest,
    });
  }, [error]);

  return (
    <html lang="en">
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Something went wrong</title>
      </head>
      <body style={page}>
        <main style={card}>
          <h1
            ref={headingRef}
            tabIndex={-1}
            style={{ margin: 0, outline: "none", font: `700 22px/1.25 ${FONT}` }}
          >
            Something went wrong
          </h1>
          <p style={{ margin: "6px 0 28px", fontSize: 13.5, lineHeight: 1.5, color: "rgba(250, 250, 250, 0.55)" }}>
            Reload the page to carry on.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{ ...button, marginBottom: 10, borderColor: "#F95F4A", background: "#F95F4A", color: "#ffffff" }}
          >
            Reload
          </button>
          <a href="/" style={button}>
            Home
          </a>
        </main>
      </body>
    </html>
  );
}
