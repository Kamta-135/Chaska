import { ImageResponse } from "next/og";

export const alt = "Chaska — Your Craving. Your Budget. Your Choice.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OgImage() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "center", padding: 80, background: "linear-gradient(135deg,#5b2a9e 0%,#2d1259 100%)", color: "#fff4dc" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 28 }}>
          <div style={{ width: 120, height: 120, borderRadius: 34, background: "#fff4dc", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 76, fontWeight: 800, color: "#5b2a9e" }}>C</div>
          <div style={{ fontSize: 118, fontWeight: 800, letterSpacing: -3 }}>Chaska</div>
        </div>
        <div style={{ marginTop: 48, fontSize: 52, fontWeight: 600, color: "#ffc93c" }}>Your Craving. Your Budget. Your Choice.</div>
        <div style={{ marginTop: 24, fontSize: 30, opacity: 0.85 }}>Smart budget meals · Group orders · FoodCoins · AI food assistant</div>
      </div>
    ),
    size,
  );
}
