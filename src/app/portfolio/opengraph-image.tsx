import { ImageResponse } from "next/og";
import { PROFILE } from "@/lib/portfolio";

export const alt = `${PROFILE.name}, ${PROFILE.role}`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** Preview card shown when the /portfolio link is shared. */
export default function Image() {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        padding: 80,
        background: "#0d0f14",
        color: "#e9ecf2",
      }}
    >
      <div style={{ fontSize: 92 }}>{PROFILE.name}</div>
      <div style={{ fontSize: 46, marginTop: 12, color: "#8b9bff" }}>{PROFILE.role}</div>
      <div style={{ fontSize: 32, marginTop: 44, color: "#a3abbd" }}>
        14+ years in enterprise platforms. RAG, agents, guardrails and MLOps.
      </div>
    </div>,
    size,
  );
}
