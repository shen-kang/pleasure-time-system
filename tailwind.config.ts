import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{js,ts,jsx,tsx,mdx}", "./components/**/*.{js,ts,jsx,tsx,mdx}", "./lib/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        canvas: "rgb(var(--canvas-rgb) / <alpha-value>)",
        panel: "rgb(var(--panel-rgb) / <alpha-value>)",
        elevated: "rgb(var(--elevated-rgb) / <alpha-value>)",
        ink: "rgb(var(--ink-rgb) / <alpha-value>)",
        mist: "rgb(var(--elevated-rgb) / <alpha-value>)",
        line: "rgb(var(--line-rgb) / <alpha-value>)",
        aqua: "rgb(var(--aqua-rgb) / <alpha-value>)",
        coral: "rgb(var(--coral-rgb) / <alpha-value>)",
        berry: "#D9467A",
        leaf: "#16A34A",
        amber: "#F59E0B",
        slate: {
          50: "rgb(var(--slate-50-rgb) / <alpha-value>)",
          100: "rgb(var(--slate-100-rgb) / <alpha-value>)",
          200: "rgb(var(--slate-200-rgb) / <alpha-value>)",
          300: "rgb(var(--slate-300-rgb) / <alpha-value>)",
          400: "rgb(var(--slate-400-rgb) / <alpha-value>)",
          500: "rgb(var(--slate-500-rgb) / <alpha-value>)",
          600: "rgb(var(--slate-600-rgb) / <alpha-value>)",
          700: "rgb(var(--slate-700-rgb) / <alpha-value>)"
        }
      },
      boxShadow: {
        soft: "var(--shadow-soft)",
        deep: "var(--shadow-deep)"
      }
    }
  },
  plugins: []
};

export default config;
