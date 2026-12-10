import { ImageResponse } from "next/og";

export const alt = "Code Feast — One live contest, one shared clock.";
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";

export default function Image() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "64px 72px",
          backgroundColor: "#0a0a0a",
          backgroundImage:
            "radial-gradient(circle at 50% 0%, rgba(255, 237, 213, 0.10), transparent 60%)",
          color: "#fafafa",
          fontFamily: "sans-serif",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "14px",
              fontSize: "28px",
              fontWeight: 600,
              letterSpacing: "-0.02em",
            }}
          >
            <div
              style={{
                width: "14px",
                height: "14px",
                borderRadius: "9999px",
                backgroundColor: "#ffedd5",
              }}
            />
            <span>Code Feast</span>
          </div>
          <div
            style={{
              fontSize: "18px",
              color: "#a3a3a3",
              border: "1px solid rgba(255, 247, 237, 0.16)",
              borderRadius: "8px",
              padding: "8px 16px",
            }}
          >
            Live DSA Contests
          </div>
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "20px",
            maxWidth: "960px",
          }}
        >
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "14px",
              fontSize: "64px",
              fontWeight: 700,
              lineHeight: 1.08,
              letterSpacing: "-0.03em",
            }}
          >
            <span>One live contest,</span>
            <span style={{ color: "#ffedd5" }}>one shared clock.</span>
          </div>
          <div
            style={{
              fontSize: "26px",
              lineHeight: 1.4,
              color: "#a3a3a3",
            }}
          >
            Pre-warmed E2B sandboxes, hidden test harnesses, and server-owned
            proctoring for Python 3, Java, and C++.
          </div>
        </div>

        <div
          style={{
            display: "flex",
            gap: "16px",
            fontSize: "18px",
            color: "#d4d4d4",
          }}
        >
          <div
            style={{
              border: "1px solid rgba(255, 247, 237, 0.14)",
              borderRadius: "8px",
              padding: "10px 18px",
              backgroundColor: "rgba(255, 255, 255, 0.03)",
            }}
          >
            E2B MicroVMs
          </div>
          <div
            style={{
              border: "1px solid rgba(255, 247, 237, 0.14)",
              borderRadius: "8px",
              padding: "10px 18px",
              backgroundColor: "rgba(255, 255, 255, 0.03)",
            }}
          >
            Auto-Grading
          </div>
          <div
            style={{
              border: "1px solid rgba(255, 247, 237, 0.14)",
              borderRadius: "8px",
              padding: "10px 18px",
              backgroundColor: "rgba(255, 255, 255, 0.03)",
            }}
          >
            3-Strike Supervision
          </div>
        </div>
      </div>
    ),
    {
      ...size,
    },
  );
}
