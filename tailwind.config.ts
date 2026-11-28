import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          '"Cairo Variable"',
          "Cairo",
          "system-ui",
          "-apple-system",
          "Segoe UI",
          "Tahoma",
          "sans-serif",
        ],
      },
      colors: {
        brand: {
          50: "#e8f7f5",
          100: "#c9ede9",
          200: "#9adcd5",
          300: "#5fc4bb",
          400: "#2fa89f",
          500: "#12897f",
          600: "#0b7168",
          700: "#0a5a54",
          800: "#0a4743",
          900: "#0a3a37",
          950: "#062624",
        },
        /* حبر دافئ (بدل الرمادي البارد): نصوص وحدود بلون بني-رملي يعطي إحساس الورق */
        ink: {
          50: "#fbf8f3",
          100: "#f4eee4",
          200: "#e7dccb",
          300: "#d3c4ab",
          400: "#a89a82",
          500: "#7d6f5a",
          600: "#5d5140",
          700: "#433a2d",
          800: "#2d261c",
          900: "#1b160f",
        },
        /* لون ثانوي نابض: مرجان وزعفران للأزرار المميزة والتنبيهات المبهجة */
        coral: {
          50: "#fff1ed",
          100: "#ffe0d7",
          300: "#ffa994",
          400: "#fb7f60",
          500: "#f0603f",
          600: "#d94a2a",
          700: "#b53a1f",
        },
        sun: {
          50: "#fff8e6",
          100: "#ffedbd",
          300: "#ffd166",
          400: "#fbbc2e",
          500: "#f59e0b",
          600: "#d97f06",
        },
        gap: {
          concept: "#ef4444",
          linking: "#f59e0b",
          application: "#8b5cf6",
          analysis: "#0891b2",
        },
      },
      boxShadow: {
        card: "0 1px 0 rgba(255,255,255,0.9) inset, 0 1px 2px rgba(67,58,45,0.07), 0 12px 28px -16px rgba(67,58,45,0.30)",
        lift: "0 1px 0 rgba(255,255,255,0.9) inset, 0 2px 4px rgba(67,58,45,0.08), 0 18px 34px -16px rgba(11,113,104,0.38)",
        glow: "0 10px 30px -10px rgba(11,113,104,0.55)",
      },
      keyframes: {
        rise: { "0%": { opacity: "0", transform: "translateY(10px)" }, "100%": { opacity: "1", transform: "translateY(0)" } },
        pop: { "0%": { opacity: "0", transform: "scale(0.96)" }, "100%": { opacity: "1", transform: "scale(1)" } },
        floaty: { "0%,100%": { transform: "translateY(0)" }, "50%": { transform: "translateY(-8px)" } },
      },
      animation: {
        rise: "rise 0.45s cubic-bezier(0.22, 1, 0.36, 1) backwards",
        pop: "pop 0.25s ease-out both",
        floaty: "floaty 6s ease-in-out infinite",
      },
      borderRadius: {
        xl2: "1.25rem",
      },
    },
  },
  plugins: [],
};

export default config;
